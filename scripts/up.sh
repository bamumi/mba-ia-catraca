#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# O servidor aplica o schema e carrega a seed antes de anunciar /health.
exec docker compose -f compose.yaml up --build --wait --wait-timeout 60
