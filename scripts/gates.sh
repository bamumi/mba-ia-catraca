#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
node -e 'if (Number(process.versions.node.split(".")[0]) < 24) { console.error("Use Node.js 24 LTS ou posterior."); process.exit(1); }'
for script in scripts/up.sh scripts/down.sh scripts/gates.sh; do
  sh -n "$script"
done
# find com -exec ... {} + propaga a falha da verificação ao chamador.
find src tests scripts -type f \( -name '*.mjs' -o -name '*.js' -o -name '*.cjs' \) -exec sh -ec 'for file do node --check "$file"; done' sh {} +
exec npm test
