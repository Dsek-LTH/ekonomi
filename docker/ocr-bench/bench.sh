#!/bin/sh
# Every photo under /receipts through PaddleOCR and each vision model in $MODELS, scored the same way (score.py).
# Results in $OUT. OLLAMA_URL points at Ollama; MODELS is space-separated, empty to skip.
#
# On the cluster the receipts are copied into the running pod (`oc cp`), never baked into an image or kept in git, so
# with WAIT_FOR_RECEIPTS set this waits for /receipts/.ready first. KEEP_SECONDS holds the pod afterwards, for `oc cp`
# of the results.
set -u
OUT=${OUT:-/out}
OLLAMA_URL=${OLLAMA_URL:-http://localhost:11434}
mkdir -p "$OUT"

if [ -n "${WAIT_FOR_RECEIPTS:-}" ]; then
  echo "Waiting for receipts: oc cp them to /receipts, then touch /receipts/.ready"
  until [ -f /receipts/.ready ]; do sleep 5; done
fi

find /receipts -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \) | sort > "$OUT/photos.txt"
echo "$(wc -l < "$OUT/photos.txt") photos, $(nproc) cores"

echo "== PaddleOCR"
# The last lines, so a failure shows its error and not only a blank.
python run_paddle.py "$OUT/photos.txt" "$OUT/paddle.json" 2>&1 | grep -v Warning | tail -3
python score.py "$OUT/paddle.json" | tail -1

for m in ${MODELS-qwen3-vl:4b-instruct qwen3-vl:8b-instruct}; do
  echo "== $m"
  until curl -sf "$OLLAMA_URL/api/version" > /dev/null; do sleep 2; done
  curl -sf "$OLLAMA_URL/api/pull" -d "{\"model\":\"$m\",\"stream\":false}" > /dev/null || { echo "pull failed"; continue; }
  safe=$(echo "$m" | tr ':/' '__')
  python run_qwen.py "$OUT/photos.txt" "$m" "$OUT/$safe.json" | tail -1
  python score.py "$OUT/$safe.json" | tail -1
done

if [ -n "${KEEP_SECONDS:-}" ]; then
  echo "Done. Results in $OUT for ${KEEP_SECONDS}s."
  sleep "$KEEP_SECONDS"
fi
