#!/bin/sh
# Optional local OpenAI-compatible endpoint (text and images) for the macOS demo.
set -eu
cd "$(dirname "$0")/.."
umask 077
node scripts/local-key.mjs
cd .openclaw-local

check() {
  printf '%s  %s\n' "$1" "$2" | shasum -a 256 -c -
}

download() {
  file=$1 url=$2 digest=$3
  if [ ! -f "$file" ]; then
    attempt=1
    until curl --http1.1 --fail --location --continue-at - --output "$file.part" "$url"; do
      if [ "$attempt" -ge 5 ]; then exit 1; fi
      attempt=$((attempt+1))
      echo "Resuming $file (attempt $attempt)" >&2
    done
    check "$digest" "$file.part"
    mv "$file.part" "$file"
  else
    check "$digest" "$file"
  fi
}

if [ "$(uname -sm)" != "Darwin arm64" ]; then
  echo "This optional installer targets Apple silicon. See README for compatible model servers." >&2
  exit 1
fi

build=b13417
download llama.tar.gz \
  "https://github.com/ggml-org/llama.cpp/releases/download/$build/llama-$build-bin-macos-arm64.tar.gz" \
  036034906f08a70be2ea4317ed4fb08ad172307652226e653e794169238912f4
if [ ! -x "llama-$build/llama-server" ]; then tar -xzf llama.tar.gz; fi

model=Qwen3.5-4B-Q4_K_M.gguf
download "$model" \
  "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/$model" \
  00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4
# Vision projector from the same pinned commit, for price-board photos.
mmproj=mmproj-F16.gguf
download "$mmproj" \
  "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/$mmproj" \
  cd88edcf8d031894960bb0c9c5b9b7e1fea6ebee02b9f7ce925a00d12891f864
exec "llama-$build/llama-server" -m "$model" --mmproj "$mmproj" --alias qwen3.5-4b \
  --host 127.0.0.1 --port 19870 --parallel 4 --kv-unified --ctx-size 65536 \
  --kv-unified-per-slot 32768 --cache-ram 0 --no-cache-idle-slots --ctx-checkpoints 2 \
  --reasoning off --temp 0 --jinja --no-slots --no-ui \
  --api-key-file model.key --cors-origins http://127.0.0.1:19870 --no-cors-credentials
