import json, sys, time, os
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
from paddleocr import PaddleOCR

photos = open(sys.argv[1]).read().split("\n")[:-1]
# oneDNN off: on the cluster's CPUs it fails ("ConvertPirAttribute2RuntimeAttribute not support"), where an M2 never
# takes that path. Threads from PADDLE_THREADS, since a pod sees every core of the node but may use only its limit.
ocr = PaddleOCR(
    lang="sv",
    use_doc_orientation_classify=True,
    use_doc_unwarping=False,
    use_textline_orientation=False,
    enable_mkldnn=False,
    cpu_threads=int(os.environ.get("PADDLE_THREADS", os.cpu_count() or 8)),
)


def to_lines(texts, boxes):
    """Boxes [x1,y1,x2,y2] -> text lines: sorted by centre y, a new line when the gap passes half a box height."""
    items = sorted(zip(texts, boxes), key=lambda tb: (tb[1][1] + tb[1][3]) / 2)
    lines, cur, cy, h = [], [], None, None
    for t, b in items:
        c = (b[1] + b[3]) / 2
        bh = b[3] - b[1]
        if cur and abs(c - cy) > max(h, bh) * 0.5:
            lines.append(cur); cur = []
        if not cur:
            cy, h = c, bh
        cur.append((b[0], t))
    if cur:
        lines.append(cur)
    return "\n".join(" ".join(t for _, t in sorted(l)) for l in lines)


out, t0 = {}, time.time()
for i, p in enumerate(photos):
    res = ocr.predict(p)[0]
    out[f"{i+1:02d}"] = to_lines(res["rec_texts"], [list(map(float, b)) for b in res["rec_boxes"]])
    print(i + 1, f"{time.time()-t0:.0f}s", flush=True)
json.dump(out, open(sys.argv[2], "w"))
print(f"{(time.time()-t0)/len(photos):.1f}s/receipt")
