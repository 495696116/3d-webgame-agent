#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
env_file=${SPARK_ENV_FILE:-.env.dgx-spark}
if [[ ! -f "$env_file" ]]; then
  echo "Copy .env.dgx-spark.example to .env.dgx-spark, or set SPARK_ENV_FILE." >&2
  exit 2
fi
stack=(docker compose --env-file "$env_file" -f docker-compose.dgx-spark.yml)
check_gpu() {
  [[ "$(uname -m)" == "aarch64" && "$(uname -s)" == "Linux" ]] || { echo "GB10 inference requires Linux/aarch64." >&2; exit 2; }
  nvidia-smi --query-gpu=name,driver_version --format=csv,noheader
}
case "${1:-up}" in
  config) "${stack[@]}" config --quiet ;;
  up)
    check_gpu
    "${stack[@]}" up -d --build --wait --wait-timeout 900 workbench probes
    "${stack[@]}" up -d --wait --wait-timeout 3600 text
    "${stack[@]}" up -d --wait --wait-timeout 3600 vision
    "${stack[@]}" ps ;;
  verify-live) python3 verify-live.py ;;
  offline)
    "${stack[@]}" stop text vision
    AI_PROVIDER=offline "${stack[@]}" up -d --build --wait workbench probes ;;
  bf16-text)
    check_gpu
    "${stack[@]}" stop vision
    TEXT_CHECKPOINT=Qwen/Qwen3-32B TEXT_REVISION="${BF16_TEXT_REVISION:-main}" TEXT_MEMORY_FRACTION=0.79 "${stack[@]}" up -d --wait --wait-timeout 3600 text ;;
  bf16-vision)
    check_gpu
    "${stack[@]}" stop text
    VISION_CHECKPOINT=Qwen/Qwen2.5-VL-32B-Instruct VISION_REVISION="${BF16_VISION_REVISION:-main}" VISION_MEMORY_FRACTION=0.79 "${stack[@]}" up -d --wait --wait-timeout 3600 vision ;;
  status) "${stack[@]}" ps ;;
  logs) "${stack[@]}" logs --tail=80 "${@:2}" ;;
  down) "${stack[@]}" down ;;
  *) echo "usage: $0 {config|up|verify-live|offline|bf16-text|bf16-vision|status|logs|down}" >&2; exit 2 ;;
esac
