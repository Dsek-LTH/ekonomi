# The receipt OCR bake-off, for running where production will (CPU only). PaddleOCR and the scripts; the vision model
# runs in Ollama's own image beside it (see README.md). No receipts in here: they are mounted at /receipts.
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl libgl1 libglib2.0-0 libgomp1 \
  && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir "paddlepaddle>=3.2,<4" "paddleocr>=3.8,<4"
WORKDIR /bench
COPY score.py run_paddle.py run_qwen.py bench.sh ./
# Models land here on the first run; mount a volume to keep them between runs.
ENV PADDLE_PDX_CACHE_HOME=/models/paddle
# OpenShift runs the container as an arbitrary user with no home of its own.
ENV HOME=/tmp PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True
ENTRYPOINT ["sh", "/bench/bench.sh"]
