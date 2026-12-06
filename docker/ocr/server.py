"""Receipt OCR for ekonomi, on our own servers: no receipt goes to an outside service (docs/stock.md, "Receipts").

    POST /read     an image -> {"text": "...", "boxes": [[x0, y0, x1, y1], ...]}: the OCR's text, one printed line per
                   line, top to bottom, and where each line is on the image, as shares of its width and height
    GET  /healthz  200 once the OCR is loaded

ekonomi parses the text itself and flags any line that does not add up, for a person to check.

The OCR is RapidOCR: PaddleOCR's PP-OCRv6 models run by ONNX Runtime, not PaddlePaddle. The small models read the same
receipts as PaddleOCR's medium ones in 1.6 s instead of 29 on the cluster (docs/stock.md, section 12). Images are held
in memory only: never written to disk and never logged.
"""
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8080"))
# A pod sees every core of its node but may use only its limit, so the threads are set, not counted.
OCR_THREADS = int(os.environ.get("OCR_THREADS", "8"))
MAX_BYTES = 15 * 1024 * 1024

ocr = None
# One receipt at a time: it already uses every thread it is given. ONNX Runtime lets go of Python's lock while it
# runs, so the server keeps answering meanwhile (PaddlePaddle did not, and the probes failed).
ocr_lock = threading.Lock()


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
    """Quads (four corners) -> text lines, each with the box around it: by each quad's centre, its height from its left
    and right edges, so a box on a skewed photo is not as tall as its slant and two printed lines are not merged. A
    new line when the gap passes half a height."""
    items = []
    for t, q in zip(texts, quads):
        (x0, y0), (x1, y1), (x2, y2), (x3, y3) = q
        items.append((t, min(x0, x3), (y0 + y1 + y2 + y3) / 4, ((y3 - y0) + (y2 - y1)) / 2, q))
    items.sort(key=lambda i: i[2])
    lines, cur, cy, h = [], [], None, None
    for t, x, c, bh, q in items:
        if cur and abs(c - cy) > max(h, bh) * 0.5:
            lines.append(cur)
            cur = []
        if not cur:
            cy, h = c, bh
        cur.append((x, t, q))
    if cur:
        lines.append(cur)
    out = []
    for line in lines:
        corners = [pt for _, _, q in line for pt in q]
        xs, ys = [p[0] for p in corners], [p[1] for p in corners]
        out.append((" ".join(t for _, t, _ in sorted(line, key=lambda i: i[0])), (min(xs), min(ys), max(xs), max(ys))))
    return out


def read(image_bytes):
    """An image's text lines with their boxes (shares of the image), or None when it is not one."""
    import cv2
    import numpy as np

    image = cv2.imdecode(np.frombuffer(image_bytes, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        return None
    with ocr_lock:
        res = ocr(image)
    if res.boxes is None:
        return []
    height, width = image.shape[:2]
    quads = [[tuple(map(float, pt)) for pt in box] for box in res.boxes]
    return [
        (text, [round(x0 / width, 4), round(y0 / height, 4), round(x1 / width, 4), round(y1 / height, 4)])
        for text, (x0, y0, x1, y1) in to_lines(list(res.txts), quads)
    ]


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
            self.send(200, {"ok": True})
        else:
            self.send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/read":
            return self.send(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BYTES:
            return self.send(413, {"error": "image missing or too large"})
        image = self.rfile.read(length)
        t = time.time()
        try:
            lines = read(image)
            if lines is None:
                return self.send(415, {"error": "not an image"})
            self.send(200, {"text": "\n".join(t for t, _ in lines), "boxes": [b for _, b in lines]})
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
    print(f"listening on {PORT}", flush=True)
    Server(("0.0.0.0", PORT), Handler).serve_forever()
