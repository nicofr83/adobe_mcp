#!/usr/bin/env bash
#
# Snapshots what git deliberately does not keep.
#
# The repository holds code and documentation, 1.4 MB of it. The material it
# excludes is either irreplaceable or paid for:
#
#   docs/journal de bord/  docs/ma vie/   the two scanned notebooks, 50 MB, and
#                                         the only copies that exist anywhere
#   docs/web_site/                        314 MB dump of cuvillier.net
#   work/documents.db                     page_replies — 205 model readings of
#                                         those pages, ~$12 of API and 2 hours
#
# Everything else derives from these for free: log_entries and passages from
# `npm run reparse`, the photo index from the catalogs, the dating proposals
# from both.
#
# Same disk as the original, so this protects against an accidental delete and
# not against the drive failing. On APFS the copies are clones — near-zero bytes
# and instant — which is what makes keeping five of them cost nothing.
set -euo pipefail

REPO="${LR_REPO:-/Users/nico/projects/adobe_mcp}"
TARGET="${LR_TARGET:-/Volumes/OWC Envoy Ultra/Pictures/lightroom}"
BACKUP_ROOT="${LR_BACKUP:-/Users/nico/projects/adobe_mcp.backup}"
KEEP=5

stamp=$(date +%Y-%m-%d_%H%M%S)
dest="$BACKUP_ROOT/$stamp"
mkdir -p "$dest"

# -c asks APFS for a clone; fall back to a real copy on any other filesystem.
copy() {
  cp -c -R "$1" "$2" 2>/dev/null || cp -R "$1" "$2"
}

for src in "docs/journal de bord" "docs/ma vie" "docs/web_site"; do
  if [ -e "$REPO/$src" ]; then
    mkdir -p "$dest/docs"
    copy "$REPO/$src" "$dest/docs/"
  else
    echo "  absent, non sauvegardé : $src" >&2
  fi
done

if [ -f "$TARGET/work/documents.db" ]; then
  mkdir -p "$dest/work"
  # A live SQLite file in WAL mode cannot be copied byte for byte and trusted.
  # .backup takes a consistent snapshot even while something else is reading.
  sqlite3 "$TARGET/work/documents.db" ".backup '$dest/work/documents.db'"
fi

# Prune oldest first; the stamp sorts chronologically as a plain string.
#
# Written for the bash macOS actually ships, which is 3.2 from 2007: no mapfile,
# and BSD head refuses the negative count GNU head accepts.
snapshots() {
  ls -1 "$BACKUP_ROOT" 2>/dev/null | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}$' | sort
}
total=$(snapshots | wc -l | tr -d ' ')
if [ "$total" -gt "$KEEP" ]; then
  snapshots | head -n "$((total - KEEP))" | while read -r dir; do
    [ -n "$dir" ] && rm -rf "${BACKUP_ROOT:?}/$dir"
  done
fi

kept=$(snapshots | wc -l | tr -d ' ')
echo "backup $stamp — $(du -sh "$dest" | cut -f1) apparent, $kept snapshots conservés"
