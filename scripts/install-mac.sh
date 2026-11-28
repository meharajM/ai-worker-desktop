#!/usr/bin/env bash
set -euo pipefail
if [ -f "$(dirname "${BASH_SOURCE[0]}")/install.sh" ]; then
  exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/install.sh" "$@"
fi
curl -fsSL https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.sh | bash -s -- "$@"
