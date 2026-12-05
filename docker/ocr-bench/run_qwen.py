import base64, json, os, sys, time, urllib.request

photos = open(sys.argv[1]).read().split("\n")[:-1]
model, out_path = sys.argv[2], sys.argv[3]
only = int(sys.argv[4]) if len(sys.argv) > 4 else len(photos)
OLLAMA = os.environ.get("OLLAMA_URL", "http://localhost:11434")
THREADS = int(os.environ.get("THREADS", os.cpu_count() or 8))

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

out, t0 = {}, time.time()
for i, p in enumerate(photos[:only]):
    img = base64.b64encode(open(p, "rb").read()).decode()
    body = {
        "model": model, "stream": False, "format": SCHEMA, "think": False,
        "messages": [{"role": "user", "content": PROMPT, "images": [img]}],
        "options": {"temperature": 0, "num_gpu": 0, "num_thread": THREADS, "num_predict": 1200},
    }
    t = time.time()
    req = urllib.request.Request(f"{OLLAMA}/api/chat", json.dumps(body).encode(), {"Content-Type": "application/json"})
    resp = json.load(urllib.request.urlopen(req, timeout=3600))
    content = resp["message"]["content"]
    try:
        out[f"{i+1:02d}"] = json.loads(content)
    except Exception:
        # Kept, with why it stopped: a thinking model that spends every token thinking returns nothing here.
        out[f"{i+1:02d}"] = {"lines": [], "total": None, "raw": content[:2000], "done_reason": resp.get("done_reason")}
    print(i + 1, f"{time.time()-t:.0f}s", flush=True)
json.dump(out, open(out_path, "w"))
print(f"{(time.time()-t0)/only:.1f}s/receipt")
