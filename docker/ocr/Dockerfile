# The receipt OCR service (server.py), built on the cluster from this folder (dumbo-m: okd/ekonomi/ocr). amd64 only:
# PaddlePaddle segfaults in a Linux arm64 container. The vision model runs in Ollama's own image beside it.
#
# The full Python image, not slim: PaddlePaddle needs libgomp. cv2 is OpenCV's headless build laid over the regular
# one, which needs libGL, and PaddleX checks for the regular package by name, so that stays installed.
FROM python:3.12
RUN pip install --no-cache-dir "paddlepaddle>=3.2,<4" "paddleocr>=3.8,<4" \
  && pip install --no-cache-dir --no-deps --force-reinstall opencv-contrib-python-headless

# OpenShift runs the container as an arbitrary user in group 0, with no home of its own.
ENV HOME=/tmp PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True PADDLE_PDX_CACHE_HOME=/opt/paddle
WORKDIR /app
COPY server.py ./

# The PaddleOCR models baked in, so a new pod serves without downloading. Importing server.py loads them and stops
# there (it serves only when run as a script).
RUN python -c "import server" && chgrp -R 0 /opt/paddle && chmod -R g=u /opt/paddle

USER 1001
EXPOSE 8080
CMD ["python", "server.py"]
