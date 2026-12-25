"""Receipt and invoice OCR for ekonomi, on our own servers: no document goes to an outside service (docs/stock.md,
"Receipts").

    POST /read     an image or a PDF -> {"text": "...", "boxes": [[x0, y0, x1, y1], ...], "outlines": [{"top": [[x, y],
                   ...], "bottom": [...]}, ...], "words": [[{"t": "...", "s": 0.99, "q": [[x, y] x4]}, ...], ...],
                   "pages": [0, ...], "turns": [0, ...]}: the OCR's text, one printed line per line, top to
                   bottom and page by page, where each line is on its page (the box around it), its outline (the top
                   and bottom edges of its words, left to right), its words (each with how sure the reader is and
                   its four corners), all as shares of the page's width and height, which page it is on (from 0), and how far
                   that page was turned clockwise to be read (0, 90 or 270: text lying on its side). The places are
                   always on the page as it was sent, not as turned. A PDF is a scanned one, with no text of its own: each page is drawn
                   as an image (pypdfium2, PDFium) and read as a photo is.
    POST /read?progress=1
                   the same, as lines of JSON while it works: {"stage": ...} for each step ("queued", "render",
                   "read", "found", "turn", "paper", "lines", with the page and counts where they apply), then
                   {"result": <the answer above>}, or {"error": "..."}. For ekonomi to show the reader what is
                   happening (api/receipt-rows).
    GET  /healthz  200 once the OCR is loaded

ekonomi parses the text itself and flags any line that does not add up, for a person to check.

The OCR is RapidOCR: PaddleOCR's PP-OCRv6 models run by ONNX Runtime, not PaddlePaddle. The small models read the same
receipts as PaddleOCR's medium ones in 1.6 s instead of 29 on the cluster (docs/stock.md, section 12). Images are held
in memory only: never written to disk and never logged.
"""
import json
import math
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8080"))
# A pod sees every core of its node but may use only its limit, so the threads are set, not counted.
OCR_THREADS = int(os.environ.get("OCR_THREADS", "8"))
MAX_BYTES = 15 * 1024 * 1024
# A scanned invoice is a page or two. More is read no further, as ekonomi's PDF text reading (lib/server/pdf-text.ts).
# Of a longer PDF, the first pages (the header) and the last (where an invoice of many rows prints its total). A page
# takes about a second and a half on the cluster.
MAX_PAGES = 5
HEAD_PAGES = 3
TAIL_PAGES = 2
# A page drawn at most this long on its longest side, as large as a photo is read (Global.max_side_len): about 250 dpi
# on an A4 page.
PAGE_SIDE = 3000

ocr = None
# One receipt at a time: it already uses every thread it is given. ONNX Runtime lets go of Python's lock while it
# runs, so the server keeps answering meanwhile (PaddlePaddle did not, and the probes failed).
ocr_lock = threading.Lock()


def load():
    """RapidOCR with the small PP-OCRv6 models, downloaded into its package the first time (at build, in the image).
    Every result kept, however unsure (text_score 0): a line read wrong does not add up and is flagged in ekonomi, a
    line dropped is just missing. No text line orientation: ekonomi has already turned the photo by its rotation tag,
    and a page whose text still lies on its side is turned whole (`upright`)."""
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
            # The longest side read, 2000 by default. A phone photo's small print reads better larger: on a 5712 px
            # photo 3000 found 9 of 9 lines where 2000 found 7, for about a second more. Beyond it nothing was gained,
            # and 6000 took four times as long. ekonomi sends at most this (lib/server/receipt-ocr.ts).
            "Global.max_side_len": 3000,
            # How sure the detector must be that a box is text, 0.5 by default. On a small, soft phone photo a whole name
            # line fell under it ("Leffe Blonde Non Alcoholic brk 330", printed plainly) and only its last word was read.
            # At 0.3 it is found, and over the test receipts two lines more were read and none less well.
            "Det.box_thresh": 0.3,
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


def slope(quads):
    """How much the printed lines climb or fall across the photo (dy per dx), from the boxes' own edges. The median of
    the wide boxes' top and bottom edges: a short box's edge says little, and the median is not thrown by a stray one."""
    found = []
    for (x0, y0), (x1, y1), (x2, y2), (x3, y3) in quads:
        width = ((x1 - x0) + (x2 - x3)) / 2
        height = ((y3 - y0) + (y2 - y1)) / 2
        if width > 3 * max(height, 1):
            found.append(((y1 - y0) + (y2 - y3)) / 2 / width)
    if not found:
        return 0.0
    found.sort()
    return found[len(found) // 2]


def to_lines(texts, quads, extras=None):
    """Quads (four corners) -> text lines, each with the box around it.

    A photographed receipt is rarely flat: it lies askew, and often curls, so its right column sits a line above or
    below the names on the left. So a line is followed box by box from left to right. Each box takes as its next the
    nearest box to its right whose centre lies on its own line carried forward (along the box's slant, or the slope
    the boxes share when the box is too short to tell), and that holds the other way too. A box is taken by one box
    only, the nearest. Each chain is a line. A box's height is from its left and right edges, so a box on a skewed
    photo is not as tall as its slant. The lines are then ordered top to bottom, set straight by the shared slope.
    `extras`, beside the texts, are carried through: each line gets its boxes' extras, left to right."""
    k = slope(quads)
    boxes = []
    for n, (t, q) in enumerate(zip(texts, quads)):
        (x0, y0), (x1, y1), (x2, y2), (x3, y3) = q
        width = ((x1 - x0) + (x2 - x3)) / 2
        h = max(((y3 - y0) + (y2 - y1)) / 2, 1)
        own = ((y1 - y0) + (y2 - y3)) / 2 / width if width > 3 * h else k
        boxes.append({
            "t": t, "q": q, "h": h, "k": own, "x": extras[n] if extras else None,
            "cx": (x0 + x1 + x2 + x3) / 4, "cy": (y0 + y1 + y2 + y3) / 4,
            "xl": min(x0, x3), "xr": max(x1, x2),
        })

    def on_line(a, b):
        """b's centre is on a's line carried to it, and a's on b's."""
        # Under half a height: measured on the test receipts, looser lets a line jump to the next.
        tol = 0.45 * min(a["h"], b["h"])
        ahead = abs(b["cy"] - (a["cy"] + a["k"] * (b["cx"] - a["cx"])))
        back = abs(a["cy"] - (b["cy"] + b["k"] * (a["cx"] - b["cx"])))
        return ahead < tol and back < tol

    n = len(boxes)
    best = [None] * n  # each box's next to the right, with the gap
    for i, a in enumerate(boxes):
        for j, b in enumerate(boxes):
            if i == j or b["cx"] <= a["cx"] or b["xl"] < a["xl"]:
                continue
            if not on_line(a, b):
                continue
            gap = b["xl"] - a["xr"]
            if best[i] is None or gap < best[i][1]:
                best[i] = (j, gap)
    taken = {}  # box -> the box that takes it, the nearest
    for i, nxt in enumerate(best):
        if nxt is None:
            continue
        j, gap = nxt
        if j not in taken or gap < best[taken[j]][1]:
            taken[j] = i
    following = {i: j for j, i in taken.items()}
    lines = []
    for start in range(n):
        if start in taken:
            continue
        chain, i = [start], start
        while i in following:
            i = following[i]
            chain.append(i)
        lines.append([boxes[i] for i in chain])
    lines.sort(key=lambda line: sum(b["cy"] - k * b["cx"] for b in line) / len(line))
    out = []
    for line in lines:
        corners = [pt for b in line for pt in b["q"]]
        xs, ys = [p[0] for p in corners], [p[1] for p in corners]
        # The words' own corners, left to right: the line's outline follows a slant or a curl, where its box cannot.
        top = [pt for b in line for pt in (b["q"][0], b["q"][1])]
        bottom = [pt for b in line for pt in (b["q"][3], b["q"][2])]
        out.append((
            " ".join(b["t"] for b in line), (min(xs), min(ys), max(xs), max(ys)), (top, bottom),
            [b["x"] for b in line],
        ))
    return out


def on_paper(texts, quads, extras):
    """The boxes on the receipt, not beside it. A photo shows what the receipt lies on too, and OCR finds a mark or
    two in a table's grain or a radiator's ribs, which would join a line and stretch its box off the paper. Most boxes
    are the receipt's, so its sides are where most boxes start and end (the 10th and 90th percentiles of their left and
    right edges). A box wholly outside them, by more than a fifth of the receipt's width, is dropped."""
    if len(quads) < 10:
        return texts, quads, extras
    lefts = sorted(min(p[0] for p in q) for q in quads)
    rights = sorted(max(p[0] for p in q) for q in quads)
    left, right = lefts[len(lefts) // 10], rights[len(rights) * 9 // 10]
    margin = (right - left) * 0.2
    kept = [
        (t, q, x)
        for t, q, x in zip(texts, quads, extras)
        if max(p[0] for p in q) >= left - margin and min(p[0] for p in q) <= right + margin
    ]
    return [t for t, _, _ in kept], [q for _, q, _ in kept], [x for _, _, x in kept]


def on_side(quads):
    """Whether the text lies on its side: more of the boxes are clearly taller than wide than the other way. A box of
    a character or two is about square and says nothing."""
    tall = wide = 0
    for (x0, y0), (x1, y1), (x2, y2), (x3, y3) in quads:
        width = (math.hypot(x1 - x0, y1 - y0) + math.hypot(x2 - x3, y2 - y3)) / 2
        height = (math.hypot(x3 - x0, y3 - y0) + math.hypot(x2 - x1, y2 - y1)) / 2
        if height > 1.5 * width:
            tall += 1
        elif width > 1.5 * height:
            wide += 1
    return tall >= 3 and tall > wide


def sureness(res):
    """How much a reading gave: its characters, each counted by how sure the reader was of its line."""
    if res.boxes is None:
        return 0.0
    return sum(float(s) * len(t) for t, s in zip(res.txts, res.scores))


def upright(image, res, step):
    """The image turned so its text can be read, its reading, and how far it was turned clockwise (0, 90 or 270). A
    screenshot or a scan has no rotation tag, so one lying on its side comes here that way and reads as nonsense.
    The boxes tell that it does, but not which way, so both are read and the surest reading of the three is kept. That
    is two more reads, for such a page only."""
    import cv2

    if res.boxes is None or not on_side(res.boxes):
        return image, res, 0
    step()
    best = (image, res, 0)
    for turn, how in ((90, cv2.ROTATE_90_CLOCKWISE), (270, cv2.ROTATE_90_COUNTERCLOCKWISE)):
        turned = cv2.rotate(image, how)
        found = ocr(turned, return_word_box=True)
        if sureness(found) > sureness(best[1]):
            best = (turned, found, turn)
    return best


def turned_back(x, y, turn):
    """A place on the turned page (shares of it) as the place on the page as it was sent."""
    if turn == 90:
        return y, 1 - x
    if turn == 270:
        return 1 - y, x
    return x, y


def quiet(**_):
    """No progress wanted."""


def read(data, step=quiet):
    """A document's text lines with their boxes, outlines (shares of the page) and pages, or None when it is neither an
    image nor a PDF. `step` is told each step as it starts or ends (see /read?progress=1)."""
    if data[:5] == b"%PDF-":
        return read_pdf(data, step)
    import cv2
    import numpy as np

    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        return None
    height, width = image.shape[:2]
    step(stage="decoded", width=width, height=height)
    return [line + (0,) for line in read_image(image, step=step, page=1, of=1)]


def read_pdf(data, step=quiet):
    """Each page drawn as an image and read: all of at most MAX_PAGES, else the first HEAD_PAGES and the last
    TAIL_PAGES. Each line keeps its page's own number. None when it cannot be opened."""
    import cv2
    import numpy as np
    import pypdfium2

    try:
        pdf = pypdfium2.PdfDocument(data)
    except pypdfium2.PdfiumError:
        return None
    out = []
    try:
        count = len(pdf)
        pages = (
            range(count)
            if count <= MAX_PAGES
            else [*range(HEAD_PAGES), *range(count - TAIL_PAGES, count)]
        )
        step(stage="pages", count=count, read=len(pages))
        for i, n in enumerate(pages):
            step(stage="render", page=i + 1, of=len(pages))
            page = pdf[n]
            width, height = page.get_size()
            bitmap = page.render(scale=PAGE_SIDE / max(width, height, 1))
            image = cv2.cvtColor(np.asarray(bitmap.to_pil().convert("RGB")), cv2.COLOR_RGB2BGR)
            # A scanned page is all paper: nothing beside it to drop.
            out += [
                line + (n,)
                for line in read_image(image, paper=False, step=step, page=i + 1, of=len(pages))
            ]
    finally:
        pdf.close()
    return out


def read_image(image, paper=True, step=quiet, page=1, of=1):
    """An image's text lines, each with its box and outline as shares of the image as it was sent, and how far it was
    turned to be read (`upright`). `paper`: a photo, which shows what
    the document lies on too (on_paper)."""
    if ocr_lock.locked():
        step(stage="queued", page=page, of=of)
    with ocr_lock:
        step(stage="read", page=page, of=of)
        # Each box's words with their own corners and scores too, so a value can be marked on its own and not with
        # its whole line (a levfaktura's due date, not the row of dates it is printed in).
        res = ocr(image, return_word_box=True)
        image, res, turn = upright(image, res, lambda: step(stage="turn", page=page, of=of))
    if res.boxes is None:
        step(stage="found", page=page, of=of, boxes=0, words=0)
        return []
    height, width = image.shape[:2]
    quads = [[tuple(map(float, pt)) for pt in box] for box in res.boxes]
    texts, scores = list(res.txts), [float(x) for x in res.scores]
    words = list(res.word_results) if res.word_results else [() for _ in texts]
    extras = list(zip(scores, words))
    step(
        stage="found",
        page=page,
        of=of,
        boxes=len(texts),
        words=sum(len(w or ()) for w in words),
        sure=round(sum(scores) / len(scores), 3) if scores else None,
    )
    if paper:
        before = len(texts)
        texts, quads, extras = on_paper(texts, quads, extras)
        step(stage="paper", page=page, of=of, dropped=before - len(texts))

    def share(pts):
        back = [turned_back(x / width, y / height, turn) for x, y in pts]
        return [[round(x, 4), round(y, 4)] for x, y in back]

    def box_of(x0, y0, x1, y1):
        (ax, ay), (bx, by) = share([(x0, y0), (x1, y1)])
        return [min(ax, bx), min(ay, by), max(ax, bx), max(ay, by)]

    def words_of(box_extras):
        """The line's words, left to right: text, how sure the reader is, and the four corners as shares."""
        out = []
        for score, ws in box_extras:
            for w in ws or ():
                text, wscore, quad = w[0], w[1], w[2]
                out.append({"t": text, "s": round(float(wscore if wscore is not None else score), 3),
                            "q": share([tuple(map(float, pt)) for pt in quad])})
        return out

    lined = to_lines(texts, quads, extras)
    step(stage="lines", page=page, of=of, lines=len(lined))
    return [
        (
            text,
            box_of(*box),
            {"top": share(top), "bottom": share(bottom)},
            words_of(ex),
            turn,
        )
        for text, box, (top, bottom), ex in lined
    ]


def answer(lines):
    return {
        "text": "\n".join(t for t, _, _, _, _, _ in lines),
        "boxes": [b for _, b, _, _, _, _ in lines],
        "outlines": [o for _, _, o, _, _, _ in lines],
        "words": [w for _, _, _, w, _, _ in lines],
        "turns": [r for _, _, _, _, r, _ in lines],
        "pages": [p for _, _, _, _, _, p in lines],
    }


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

    def stream(self, image):
        """/read?progress=1: each step as a line of JSON, then the answer. HTTP/1.0, so the end of the answer is the
        connection closing and nothing needs its length."""
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

        def line(body):
            self.wfile.write(json.dumps(body, ensure_ascii=False).encode() + b"\n")
            self.wfile.flush()

        try:
            lines = read(image, step=lambda **kw: line(kw))
            line({"result": answer(lines)} if lines is not None else {"error": "not an image or a PDF"})
        except Exception as e:  # noqa: BLE001
            print(f"{self.path} failed: {type(e).__name__}: {e}", flush=True)
            line({"error": type(e).__name__})

    def do_POST(self):
        if self.path not in ("/read", "/read?progress=1"):
            return self.send(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BYTES:
            return self.send(413, {"error": "image missing or too large"})
        image = self.rfile.read(length)
        t = time.time()
        try:
            if self.path == "/read?progress=1":
                return self.stream(image)
            lines = read(image)
            if lines is None:
                return self.send(415, {"error": "not an image or a PDF"})
            self.send(200, answer(lines))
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
