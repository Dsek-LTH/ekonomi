"""Receipt OCR for ekonomi, on our own servers: no receipt goes to an outside service (docs/stock.md, "Receipts").

    POST /read     an image -> {"text": "..."}: the OCR's text, one printed line per line, top to bottom
    POST /vision   an image -> {"lines": [{nr, name, qty, price, sum}], "total": n | null}: Qwen3-VL's reading
    GET  /healthz  200 once the OCR is loaded

ekonomi asks /read first and parses the text itself. It asks /vision only for a receipt whose read lines do not add up
to its printed total, and takes that answer only if its lines do: a vision model can invent a line that looks right
(4 x 170 for 30 x 139 on a real receipt), and only the printed total shows it.

The OCR is RapidOCR: PaddleOCR's PP-OCRv6 models run by ONNX Runtime, not PaddlePaddle. The small models read the same
receipts as PaddleOCR's medium ones in 1.6 s instead of 29 on the cluster (docs/stock.md, section 12).

The vision model runs in Ollama at OLLAMA_URL, in the same pod on the cluster, never the shared public one. /vision
answers 503 until the model is pulled, or when VISION_MODEL is empty. Images are held in memory only: never written
to disk and never logged.
"""
import base64
import json
import os
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8080"))
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
VISION_MODEL = os.environ.get("VISION_MODEL", "qwen3-vl:8b-instruct")
# A pod sees every core of its node but may use only its limit, so the threads are set, not counted. Measured on the
# cluster: the OCR scales with its threads, the vision model wants every physical core and nothing from hyperthreads.
OCR_THREADS = int(os.environ.get("OCR_THREADS", "8"))
VISION_THREADS = int(os.environ.get("VISION_THREADS", os.cpu_count() or 8))
# The longest side of what the vision model is shown. Its tokens grow with the photo, so 1280 halves the time of a
# full-size photo and read the same receipts. Less gains nothing: the model scales up to about the same.
VISION_MAX_SIDE = int(os.environ.get("VISION_MAX_SIDE", "1280"))
MAX_BYTES = 15 * 1024 * 1024

ocr = None
# One receipt at a time per engine: each already uses every thread it is given. ONNX Runtime lets go of Python's lock
# while it runs, so the server keeps answering meanwhile (PaddlePaddle did not, and the probes failed).
ocr_lock = threading.Lock()
vision_lock = threading.Lock()
vision_ready = threading.Event()


def load():
    """RapidOCR with the small PP-OCRv6 models, downloaded into its package the first time (at build, in the image).
    Every result kept, however unsure (text_score 0): a line read wrong does not add up and is flagged in ekonomi, a
    line dropped is just missing. No text line orientation: ekonomi has already turned the photo upright."""
    global ocr
    import onnxruntime
    from rapidocr import LangDet, LangRec, ModelType, OCRVersion, RapidOCR

    # ONNX Runtime reports usage events to Microsoft. Nothing from here goes out.
    onnxruntime.disable_telemetry_events()
    ocr = RapidOCR(
        params={
            "Global.log_level": "error",
            "Global.text_score": 0.0,
            "Global.use_cls": False,
            # PP-OCRv6 has one multilingual model per size, Swedish included: "en" picks it.
            "Det.lang_type": LangDet.EN,
            "Det.model_type": ModelType.SMALL,
            "Det.ocr_version": OCRVersion.PPOCRV6,
            "Rec.lang_type": LangRec.EN,
            "Rec.model_type": ModelType.SMALL,
            "Rec.ocr_version": OCRVersion.PPOCRV6,
            "EngineConfig.onnxruntime.intra_op_num_threads": OCR_THREADS,
            "EngineConfig.onnxruntime.inter_op_num_threads": 1,
        }
    )


def to_lines(texts, quads):
    """Quads (four corners) -> text lines: by each quad's centre, its height from its left and right edges, so a box on
    a skewed photo is not as tall as its slant and two printed lines are not merged. A new line when the gap passes
    half a height."""
    items = []
    for t, q in zip(texts, quads):
        (x0, y0), (x1, y1), (x2, y2), (x3, y3) = q
        items.append((t, min(x0, x3), (y0 + y1 + y2 + y3) / 4, ((y3 - y0) + (y2 - y1)) / 2))
    items.sort(key=lambda i: i[2])
    lines, cur, cy, h = [], [], None, None
    for t, x, c, bh in items:
        if cur and abs(c - cy) > max(h, bh) * 0.5:
            lines.append(cur)
            cur = []
        if not cur:
            cy, h = c, bh
        cur.append((x, t))
    if cur:
        lines.append(cur)
    return "\n".join(" ".join(t for _, t in sorted(line)) for line in lines)


def read(image_bytes):
    """An image's text, or None when it is not one."""
    import cv2
    import numpy as np

    image = cv2.imdecode(np.frombuffer(image_bytes, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        return None
    with ocr_lock:
        res = ocr(image)
    if res.boxes is None:
        return ""
    quads = [[tuple(map(float, pt)) for pt in box] for box in res.boxes]
    return to_lines(list(res.txts), quads)


SCHEMA = {
    "type": "object",
    "properties": {
        "lines": {
            "type": "array",
            # A bound the model cannot write past, so one stuck repeating a line ends its list instead of running on
            # until the token cap cuts its answer off mid-JSON. Fifteen products with their pant lines is 30.
            "maxItems": 40,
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
    load()
    threading.Thread(target=pull_vision_model, daemon=True).start()
    print(f"listening on {PORT}", flush=True)
    Server(("0.0.0.0", PORT), Handler).serve_forever()
