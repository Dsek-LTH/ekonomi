# Receipt and invoice OCR

Reads photographed Systembolaget receipts for the stock delivery sheet (`Läs kvitto`), and photographed or scanned
levfakturor (`src/lib/server/invoice-prefill.ts`). It runs on our own servers. No document goes to an outside service,
because receipts carry names and card digits and invoices carry account numbers. `docs/stock.md`, section 12,
has the measurements behind the choices here.

- `POST /read` takes an image or a PDF and answers `{"text": ..., "boxes": [...], "outlines": [...], "pages": [...], "turns": [...]}`
  with the OCR's text, where each of its lines is on its page (shares of its width and height, for marking it in the
  viewer) and which page that is: RapidOCR, which runs PaddleOCR's small PP-OCRv6 models on ONNX Runtime, in a second
  or two a page. A PDF is a scanned one: each page, at most five, is drawn as an image by pypdfium2 (PDFium) and read
  as a photo is. A page whose text lies on its side (a screenshot or scan with no rotation tag) is turned and read
  again, and `turns` says how far. The places are still on the page as it was sent. ekonomi parses the text itself (`src/lib/stock/receipt.ts`, `src/lib/domain/invoice-text.ts`).
- `GET /healthz`.

ekonomi finds it at `OCR_URL`. Without that variable, only PDFs with a text layer can be read.

## Locally

`pnpm db:up` builds and starts it in Docker as `ekonomi-ocr`, beside postgres and minio, at
`http://localhost:8866`. Rebuild it after changing `server.py`:

```sh
docker compose up -d --build ocr
```

Or run it without Docker:

```sh
cd docker/ocr
python3.12 -m venv .venv
.venv/bin/pip install "rapidocr>=3.10,<4" "onnxruntime>=1.32,<2" "pypdfium2>=5,<6"
PORT=8866 .venv/bin/python server.py
```

Then set `OCR_URL=http://localhost:8866` in `.env`. The models download on the first start.

## On the cluster

dumbo-m `okd/ekonomi/ocr` builds this folder's Dockerfile from ekonomi's main branch and runs it. It is
reachable only from the ekonomi pods. Start a build after changing
`server.py`:

```sh
oc -n ekonomi start-build ekonomi-ocr
```
