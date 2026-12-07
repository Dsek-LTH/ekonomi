# The receipt and invoice OCR service (server.py), built on the cluster from this folder (dumbo-m: okd/ekonomi/ocr).
#
# cv2 is OpenCV's headless build laid over the regular one RapidOCR asks for, which needs libGL.
FROM python:3.12-slim
# pypdfium2 draws a scanned PDF's pages as images (PDFium, the engine Chrome uses), with nothing else to install.
RUN pip install --no-cache-dir "rapidocr>=3.10,<4" "onnxruntime>=1.32,<2" "pypdfium2>=5,<6" \
  && pip install --no-cache-dir --no-deps --force-reinstall opencv-python-headless

# OpenShift runs the container as an arbitrary user in group 0, with no home of its own.
ENV HOME=/tmp
WORKDIR /app
COPY server.py ./

# The OCR models baked in (into RapidOCR's package), so a new pod serves without downloading.
RUN python -c "import server; server.load()"

USER 1001
EXPOSE 8080
CMD ["python", "server.py"]
