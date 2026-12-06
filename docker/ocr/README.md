# Receipt OCR

Reads photographed Systembolaget receipts for the stock delivery sheet (`Läs kvitto`). It runs on our own servers.
No receipt goes to an outside service, because receipts carry names and card digits. `docs/stock.md`, section 12,
has the measurements behind the choices here.

- `POST /read` takes an image and answers `{"text": ...}` with the OCR's text: RapidOCR, which runs PaddleOCR's
  small PP-OCRv6 models on ONNX Runtime, in a second or two. ekonomi parses the text itself
  (`src/lib/stock/receipt.ts`).
- `POST /vision` takes an image and answers with Qwen3-VL 8B's lines, through Ollama in the same pod. ekonomi asks it
  only when the text's lines do not meet the printed total, and keeps its answer only if its lines do.
- `GET /healthz`.

ekonomi finds it at `OCR_URL`. Without that variable, only PDF receipts can be read.

## Locally

```sh
cd docker/ocr
python3.12 -m venv .venv
.venv/bin/pip install "rapidocr>=3.10,<4" "onnxruntime>=1.32,<2"
PORT=8866 VISION_MODEL= .venv/bin/python server.py
```

Then set `OCR_URL=http://localhost:8866` in `.env`. The models download on the first start. An empty
`VISION_MODEL` leaves out the vision model, which is too large for most laptops: photos are then read by the OCR
alone.

## On the cluster

dumbo-m `okd/ekonomi/ocr` builds this folder's Dockerfile from ekonomi's main branch and runs it with
Ollama beside it, on localhost. It is reachable only from the ekonomi pods. Start a build after changing
`server.py`:

```sh
oc -n ekonomi start-build ekonomi-ocr
```
