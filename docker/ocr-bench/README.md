# Receipt OCR bake-off

Measures how well, and how fast, local OCR reads photographed Systembolaget till receipts, on the hardware production
runs on (CPU only). Nothing leaves the machine: PaddleOCR runs in this image, the vision models in Ollama beside it.
Background and results so far: docs/stock.md, section 12.

The score needs no answer key. A line counts when its article number, quantity, price and sum agree
(quantity times price is the sum), and a receipt counts as whole when its lines add up to its printed total.

## Receipts

Real receipts hold names and card digits. Keep them out of this directory, out of git and out of any image: mount
them at run time. The utlägg list's "Ladda ned alla kvitton" gives a zip of them.

## Run

```sh
docker build --platform linux/amd64 -t ocr-bench docker/ocr-bench
docker network create ocr-bench
docker run -d --name ollama --network ocr-bench -v ollama-models:/root/.ollama ollama/ollama
docker run --rm --network ocr-bench \
  -e OLLAMA_URL=http://ollama:11434 -e MODELS="qwen3-vl:4b-instruct qwen3-vl:8b-instruct" \
  -v /path/to/receipts:/receipts:ro -v "$PWD/ocr-out:/out" -v paddle-models:/models \
  ocr-bench
```

PaddlePaddle segfaults in a Linux arm64 container (seen on an M2), so build for amd64, which is what the cluster
runs. On a Mac it then runs emulated, slowly but correctly.

`THREADS` sets the threads Ollama is asked for (default: every core the container sees). On Kubernetes the same two
containers run as one pod, Ollama as a sidecar on `localhost:11434`, with the receipts from a volume.

Each engine prints seconds per receipt and a line such as
`TOTAL: 43 consistent lines of 43 read, 6/15 receipts whole`. The raw output is in `/out` for reading one receipt
against the photo.

## On the cluster

dumbo-m has it as `okd/ekonomi/ocr-bench`: these scripts in a ConfigMap, run by a suspended CronJob that is only ever
started by hand, on the stock `python:3.12` image (nothing is built; `setup.sh` there installs PaddleOCR in a venv,
with OpenCV's headless build over the regular one since a non-root pod has no libGL). Ollama runs as a sidecar in the
same pod, so no receipt leaves the pod (not to the shared, public `llm.dsek.se` either). Models, receipts and results
live in emptyDirs and go with the pod. A change to the scripts here is copied into that ConfigMap by hand.

```sh
oc -n ekonomi create job --from=cronjob/ocr-bench ocr-bench-$(date +%s)
pod=$(oc -n ekonomi get pod -l app=ocr-bench -o name | tail -1 | cut -d/ -f2)
oc -n ekonomi cp ./receipts "$pod":/receipts -c bench
oc -n ekonomi exec "$pod" -c bench -- touch /receipts/.ready
oc -n ekonomi logs -f "$pod" -c bench                  # seconds per receipt and the score, per engine
oc -n ekonomi cp "$pod":/out ./ocr-out -c bench        # within the hour the pod is kept
```

Ollama gets 32 cores and up to 48 GiB, the bench 16 cores. Change `THREADS` with Ollama's CPU limit.
