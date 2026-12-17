#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Mantém o volume para uma subida posterior; encerra portas e containers.
exec docker compose -f compose.yaml down
