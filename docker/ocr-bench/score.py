"""Score OCR output on Systembolaget store receipts without a key.

A line counts when it has an article number (5-8 digits) and qty * price == line sum.
A receipt counts as whole when its consistent lines (plus pant) add up to its printed total.
Input: a JSON file {receipt_id: {"lines": [...], "total": float|None}} or raw text per receipt.
"""
import json, re, sys

NUM = r"(-?\s?\d{1,3}(?:[ .]\d{3})*\s?,\s?\d{1,2})"
MUL = r"\s*[*x×+#]\s*"


def money(s):
    s = s.replace(" ", "").replace(".", "")
    return float(s.replace(",", ".")) if "," in s else float(s)


def parse_text(text):
    """Classic OCR text -> lines and total, the parser production would use."""
    lines, total = [], None
    for raw in text.splitlines():
        t = raw.strip()
        m = re.search(r"^(\d{5,8})\s+(\d{1,4})" + MUL + NUM + r"\s+" + NUM, t)
        if m:
            lines.append({"nr": m.group(1), "qty": int(m.group(2)), "price": money(m.group(3)), "sum": money(m.group(4))})
            continue
        # One of it: no "qty *", just the article number and its sum.
        m = re.search(r"^(\d{5,8})\s+" + NUM + r"\s*$", t)
        if m:
            v = money(m.group(2))
            lines.append({"nr": m.group(1), "qty": 1, "price": v, "sum": v})
            continue
        m = re.search(r"Pant\s*[\d.,]*\s+(\d{1,4})" + MUL + NUM + r"\s+" + NUM, t)
        if m:
            lines.append({"nr": "pant", "qty": int(m.group(1)), "price": money(m.group(2)), "sum": money(m.group(3))})
            continue
        m = re.search(r"^[TtlI1]ota[l\]1|I]\s+" + NUM + r"\s*k", t)
        if m:
            total = money(m.group(1))
    return {"lines": lines, "total": total}


def score(r):
    # A return prints the sum negative and the price positive.
    ok = [l for l in r["lines"] if abs(abs(l["qty"] * l["price"]) - abs(l["sum"])) < 0.01]
    whole = r.get("total") is not None and ok and abs(abs(sum(l["sum"] for l in ok)) - abs(r["total"])) < 0.01
    return len(r["lines"]), len(ok), bool(whole)


if __name__ == "__main__":
    data = json.load(open(sys.argv[1]))
    tl = tok = tw = 0
    for rid, r in sorted(data.items()):
        if isinstance(r, str):
            r = parse_text(r)
        n, ok, whole = score(r)
        tl += n; tok += ok; tw += whole
        print(f"{rid}: {ok}/{n} lines consistent, total {'OK' if whole else '-'}")
    print(f"TOTAL: {tok} consistent lines of {tl} read, {tw}/{len(data)} receipts whole")
