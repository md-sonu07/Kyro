#!/bin/bash
set -euo pipefail

# Builds a self-contained macOS backend binary using PyInstaller.
# Note: requires pyinstaller to be installed in apps/backend/.venv.
# Do NOT run automatically without user approval to install pyinstaller.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
BACKEND_DIR="$ROOT_DIR/apps/backend"
PYTHON_BIN="$BACKEND_DIR/.venv/bin/python"
OUT_DIR="$ROOT_DIR/apps/desktop/build/backend"

if [ ! -x "$PYTHON_BIN" ]; then
  echo "Error: Python virtualenv not found at $PYTHON_BIN" >&2
  exit 1
fi

if ! "$PYTHON_BIN" -m PyInstaller --version >/dev/null 2>&1; then
  echo "Error: PyInstaller is not installed in $BACKEND_DIR/.venv." >&2
  echo "Install it first (after approval): $BACKEND_DIR/.venv/bin/pip install pyinstaller" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
cd "$BACKEND_DIR"

"$PYTHON_BIN" -m PyInstaller \
  --noconfirm \
  --clean \
  --onedir \
  --name kyro-backend \
  --distpath "$OUT_DIR" \
  --workpath "$ROOT_DIR/apps/backend/build/pyinstaller" \
  --specpath "$ROOT_DIR/apps/backend/build/pyinstaller" \
  --collect-all edge_tts \
  --collect-all Quartz \
  --collect-all AppKit \
  --collect-all ApplicationServices \
  --hidden-import uvicorn.logging \
  --hidden-import uvicorn.loops.auto \
  --hidden-import uvicorn.protocols.http.auto \
  --hidden-import uvicorn.protocols.websockets.auto \
  --hidden-import uvicorn.lifespan.on \
  app/main.py

echo "Built backend bundle at $OUT_DIR/kyro-backend"
echo "After building, add extraResources to apps/desktop/package.json:"
echo '  "extraResources": [{ "from": "build/backend/kyro-backend", "to": "backend" }]'
