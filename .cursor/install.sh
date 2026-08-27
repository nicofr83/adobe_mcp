#!/usr/bin/env bash
# Cloud Agent bootstrap for adobe_mcp.
#
# The repository is five independent Node/TypeScript packages, each with its own
# package-lock.json (there is no workspace root). This script refreshes every
# package's dependencies and provides a Linux stand-in for the macOS `sips` tool
# the project shells out to. It is idempotent: safe to run repeatedly.
set -euo pipefail

cd "$(dirname "$0")/.."
REPO="$PWD"

echo "== adobe_mcp install =="
echo "node $(node -v)  npm $(npm -v)"

# --- Linux `sips` shim -------------------------------------------------------
# macOS-only tool; needed by the get_image MCP tool and the review thumbnails.
# Pillow decodes leniently like ImageIO, which the project depends on.
echo "-- ensuring Python/Pillow for the sips shim"
python3 -m pip install --user --quiet --disable-pip-version-check Pillow \
  || python3 -m pip install --break-system-packages --quiet --disable-pip-version-check Pillow

echo "-- installing the sips shim"
if [ -w /usr/local/bin ] || sudo -n true 2>/dev/null; then
  # /usr/local/bin is on the default PATH; prefer it so a bare `sips` resolves.
  if [ -w /usr/local/bin ]; then
    install -m 0755 "$REPO/.cursor/sips" /usr/local/bin/sips
  else
    sudo install -m 0755 "$REPO/.cursor/sips" /usr/local/bin/sips
  fi
else
  # Fall back to a user bin and make sure it is on PATH for future shells.
  mkdir -p "$HOME/.local/bin"
  install -m 0755 "$REPO/.cursor/sips" "$HOME/.local/bin/sips"
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) : ;;
    *) echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.bashrc" ;;
  esac
fi

# --- Node dependencies, one package at a time --------------------------------
for pkg in extractor packages/photo-index packages/documents packages/dating packages/review; do
  echo "-- npm ci: $pkg"
  ( cd "$REPO/$pkg" && npm ci --no-audit --no-fund )
done

echo "== install complete =="
