"""Receipt OCR for ekonomi, on our own servers: no receipt goes to an outside service (docs/stock.md, "Receipts").

    POST /read     an image -> {"text": "..."}: PaddleOCR's text, one printed line per line, top to bottom
    POST /vision   an image -> {"lines": [{nr, name, qty, price, sum}], "total": n | null}: Qwen3-VL's reading
    GET  /healthz  200 once PaddleOCR is loaded

ekonomi asks /read first and parses the text itself. It asks /vision only for a receipt whose read lines do not add up
to its printed total, and takes that answer only if its lines do: a vision model can invent a line that looks right
(4 x 170 for 30 x 139 on a real receipt), and only the printed total shows it.

The vision model runs in Ollama at OLLAMA_URL, in the same pod on the cluster, never the shared public one. /vision
answers 503 until the model is pulled, or when VISION_MODEL is empty. Images are held in memory only: never written
to disk and never logged.
"""
import base64
import json
import multiprocessing
import os
import threading
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

PORT = int(os.environ.get("PORT", "8080"))
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
VISION_MODEL = os.environ.get("VISION_MODEL", "qwen3-vl:8b-instruct")
# A pod sees every core of its node but may use only its limit, so the threads are set, not counted. Measured on the
# cluster (docs/stock.md, section 12): PaddleOCR gains little past 8 threads, the vision model wants every physical
# core and nothing from hyperthreads.
PADDLE_THREADS = int(os.environ.get("PADDLE_THREADS", "8"))
VISION_THREADS = int(os.environ.get("VISION_THREADS", os.cpu_count() or 8))
# The longest side PaddleOCR detects text on. Larger photos are scaled down for detection only, and lines are still
# read at full size: 1280 read the same receipts as no limit, about a quarter faster.
PADDLE_DET_LIMIT = int(os.environ.get("PADDLE_DET_LIMIT", "1280"))
# The longest side of what the vision model is shown. Its tokens grow with the photo, so 1280 halves the time of a
# full-size photo and read the same receipts. Less gains nothing: the model scales up to about the same.
VISION_MAX_SIDE = int(os.environ.get("VISION_MAX_SIDE", "1280"))
MAX_BYTES = 15 * 1024 * 1024

# PaddleOCR runs in a process of its own: it holds Python's lock for a whole receipt, and in this process that left
# the server unable to accept a connection, so the cluster's probes failed and the container was restarted mid-read.
# One worker, so one receipt at a time: it already uses every thread it is given.
ocr = None
pool = None
pool_lock = threading.Lock()
vision_lock = threading.Lock()
vision_ready = threading.Event()


def load():
    """In the worker: PaddleOCR and its models. oneDNN off, since on the cluster's CPUs it fails
    ("ConvertPirAttribute2RuntimeAttribute not support")."""
    global ocr
    from paddleocr import PaddleOCR

    ocr = PaddleOCR(
        lang="sv",
        use_doc_orientation_classify=True,
        use_doc_unwarping=False,
        use_textline_orientation=False,
        enable_mkldnn=False,
        cpu_threads=PADDLE_THREADS,
        text_det_limit_side_len=PADDLE_DET_LIMIT,
        text_det_limit_type="max",
    )


def to_lines(texts, boxes):
    """Boxes [x1,y1,x2,y2] -> text lines: sorted by centre y, a new line when the gap passes half a box height."""
    items = sorted(zip(texts, boxes), key=lambda tb: (tb[1][1] + tb[1][3]) / 2)
    lines, cur, cy, h = [], [], None, None
    for t, b in items:
        c = (b[1] + b[3]) / 2
        bh = b[3] - b[1]
        if cur and abs(c - cy) > max(h, bh) * 0.5:
            lines.append(cur)
            cur = []
        if not cur:
            cy, h = c, bh
        cur.append((b[0], t))
    if cur:
        lines.append(cur)
    return "\n".join(" ".join(t for _, t in sorted(line)) for line in lines)


def predict(image_bytes):
    """In the worker: an image's text, or None when it is not one."""
    import cv2
    import numpy as np

    image = cv2.imdecode(np.frombuffer(image_bytes, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        return None
    res = ocr.predict(image)[0]
    return to_lines(res["rec_texts"], [list(map(float, b)) for b in res["rec_boxes"]])


def ready():
    """In the worker: true once load() has run, so the server listens only when PaddleOCR can read."""
    return ocr is not None


def new_pool():
    global pool
    pool = ProcessPoolExecutor(max_workers=1, mp_context=multiprocessing.get_context("spawn"), initializer=load)
    pool.submit(ready).result()


def read(image_bytes):
    try:
        return pool.submit(predict, image_bytes).result()
    except BrokenProcessPool:
        # The worker died (out of memory, a crash in PaddlePaddle). A new one for the next receipt.
        with pool_lock:
            new_pool()
        raise


SCHEMA = {
    "type": "object",
    "properties": {
        "lines": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "nr": {"type": "string"},
                    "name": {"type": "string"},
                    "qty": {"type": "integer"},
                    "price": {"type": "number"},
                    "sum": {"type": "number"},
                },
                "required": ["nr", "qty", "price", "sum"],
            },
        },
        "total": {"type": ["number", "null"]},
    },
    "required": ["lines", "total"],
}
PROMPT = (
    "This is a Swedish Systembolaget receipt. List every product line: the article number (the digits before "
    "the quantity), the product name above it, quantity, unit price and line sum. A '+ Pant' line is its own line "
    "with nr 'pant'. Returns have negative sums. Give the printed Total. Swedish decimals use comma."
)


def ollama(path, body, timeout):
    req = urllib.request.Request(f"{OLLAMA_URL}{path}", json.dumps(body).encode(), {"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=timeout))


def pull_vision_model():
    """In the background, so PaddleOCR serves while a few GB download. Retried: Ollama may start after us."""
    while VISION_MODEL:
        try:
            ollama("/api/pull", {"model": VISION_MODEL, "stream": False}, timeout=3600)
            vision_ready.set()
            print(f"{VISION_MODEL} ready", flush=True)
            return
        except Exception as e:  # noqa: BLE001
            print(f"pull {VISION_MODEL}: {e}", flush=True)
            time.sleep(30)


def shrink(image_bytes, side):
    """The photo with its longest side at most `side`, as JPEG. As it came when already small, or not an image."""
    import cv2
    import numpy as np

    image = cv2.imdecode(np.frombuffer(image_bytes, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        return image_bytes
    h, w = image.shape[:2]
    f = side / max(h, w)
    if f >= 1:
        return image_bytes
    image = cv2.resize(image, (round(w * f), round(h * f)), interpolation=cv2.INTER_AREA)
    return cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes()


def vision(image_bytes):
    image_bytes = shrink(image_bytes, VISION_MAX_SIDE)
    body = {
        "model": VISION_MODEL,
        "stream": False,
        "format": SCHEMA,
        # The thinking variants spend every token thinking even so: VISION_MODEL is an -instruct one.
        "think": False,
        "messages": [{"role": "user", "content": PROMPT, "images": [base64.b64encode(image_bytes).decode()]}],
        # A full-size photo is up to 4 000 tokens, which filled Ollama's default context of 4 096 and cut the answer
        # off after three tokens. The answer is capped at 1 500: 15 lines took about 1 000, and a photo the model
        # cannot read can otherwise run on for minutes, holding up the next receipt.
        "options": {
            "temperature": 0,
            "num_gpu": 0,
            "num_thread": VISION_THREADS,
            "num_ctx": 16384,
            "num_predict": 1500,
        },
    }
    with vision_lock:
        resp = ollama("/api/chat", body, timeout=600)
    return json.loads(resp["message"]["content"])


class Handler(BaseHTTPRequestHandler):
    def send(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/healthz":
            self.send(200, {"ok": True, "vision": vision_ready.is_set()})
        else:
            self.send(404, {"error": "not found"})

    def do_POST(self):
        if self.path not in ("/read", "/vision"):
            return self.send(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BYTES:
            return self.send(413, {"error": "image missing or too large"})
        image = self.rfile.read(length)
        t = time.time()
        try:
            if self.path == "/read":
                text = read(image)
                if text is None:
                    return self.send(415, {"error": "not an image"})
                self.send(200, {"text": text})
            else:
                if not vision_ready.is_set():
                    return self.send(503, {"error": "vision model not ready"})
                self.send(200, vision(image))
        except Exception as e:  # noqa: BLE001
            # The error only: what failed, never what the receipt said.
            print(f"{self.path} failed: {type(e).__name__}: {e}", flush=True)
            self.send(500, {"error": type(e).__name__})
        finally:
            print(f"{self.path} {time.time() - t:.1f}s", flush=True)

    def log_message(self, *args):
        # The timing line above is the log. The default one adds nothing and is noise from the probes.
        pass


class Server(ThreadingHTTPServer):
    # Room for the probes and a waiting request while a receipt is read.
    request_queue_size = 64
    daemon_threads = True


if __name__ == "__main__":
    new_pool()
    threading.Thread(target=pull_vision_model, daemon=True).start()
    print(f"listening on {PORT}", flush=True)
    Server(("0.0.0.0", PORT), Handler).serve_forever()
