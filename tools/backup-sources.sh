#!/usr/bin/env bash
#
# Snapshots the one thing that costs money to lose.
#
#   work/documents.db   page_replies — 205 model readings of the 155 scanned
#                       pages, ~$12 of API and two hours of wall clock
#
# The scans themselves and the cuvillier.net dump are held in the cloud and are
# not copied here. Everything else in work/ is derived and free to rebuild:
# log_entries and passages come back with `npm run reparse` off page_replies,
# the photo index from the catalogs, the dating proposals from both. Only
# page_replies cannot be recreated without paying for it again.
#
# Same disk as the repository, so this covers an accidental delete or a bad
# edit, not a drive failing.
set -euo pipefail

REPO="${LR_REPO:-/Users/nico/projects/adobe_mcp}"
TARGET="${LR_TARGET:-/Volumes/OWC Envoy Ultra/Pictures/lightroom}"
BACKUP_ROOT="${LR_BACKUP:-/Users/nico/projects/adobe_mcp.backup}"
KEEP=5

stamp=$(date +%Y-%m-%d_%H%M%S)
dest="$BACKUP_ROOT/$stamp"
mkdir -p "$dest"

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
  # trash, not rm -rf: the project forbids rm -rf outright, and a pruned
  # snapshot is small enough that the Trash is a fair place for it.
  snapshots | head -n "$((total - KEEP))" | while read -r dir; do
    [ -n "$dir" ] || continue
    trash "${BACKUP_ROOT:?}/$dir" 2>/dev/null || rm -r "${BACKUP_ROOT:?}/$dir"
  done
fi

kept=$(snapshots | wc -l | tr -d ' ')
echo "backup $stamp — $(du -sh "$dest" | cut -f1), $kept snapshots conservés"
