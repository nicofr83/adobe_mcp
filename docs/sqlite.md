# The SQLite stores

Four derived databases, all in `/Volumes/OWC Envoy Ultra/Pictures/lightroom/work/`
(`LR_TARGET` overrides the root). Beside them sit read-only snapshots of
Lightroom's own catalogs — `catalog-snapshot.mcat`, `classic-snapshot.lrcat` —
which nothing here writes.

They stay separate because their lifecycles differ, and merging them would put
all four at the mercy of the most destructive one. Measured 2026-08-26.

---

## `mcp-index.db` — 91 MB

**What the MCP server answers from.** Everything the two Lightroom catalogs and
the derived passes know about a photograph, joined on file path and flattened
for query. **`build-index` deletes the file and writes it again**, so nothing
that cannot be recomputed may live here.

| Table | Rows | Holds |
|---|---|---|
| `photos` | 42 913 | one row per photograph — path, album, date, camera, position, place, rating, `sha256`, `cloudAssetId` |
| `photo_tags` | 971 570 | Adobe's auto-tags with confidence, and Classic's keywords |
| `photo_albums` | 88 968 | membership, many-to-many: a photo sits in up to four albums |
| `photo_people` | 13 617 | named faces with their boxes |
| `tags` | 8 029 | tag vocabulary, `kind` = `ai` or `user` |
| `albums` | 677 | the two-level cloud hierarchy, with each album's inferred year and month |
| `people` | 133 | named face clusters |
| `photo_proposals` | 93 | a date and position inferred from the logbook — copied from `dating.db`, never merged into `photos` |
| `photo_doubts` | 920 | why a photograph has none, with the reason |
| `photos_fts` | — | FTS5 over path, album, group, place, people, tags, caption and OCR text |
| `meta` | 2 | build watermark |

## `documents.db` — 1.2 MB

**The written record.** The ship's logbook and the memoir, transcribed from
scans, plus the web galleries parsed locally. **The only irreplaceable database
in the project** — `page_replies` is 205 model readings that cost $12 and two
hours, and `tools/backup-sources.sh` snapshots this file alone on every push.

| Table | Rows | Holds |
|---|---|---|
| `log_entries` | 1 012 | one ruled line of the logbook — date, time, position, place, remark. 654 carry a coordinate |
| `passages` | 1 859 | prose, with the day it names when the text gives one |
| `page_replies` | 205 | every model reply verbatim, keyed by page and mode. `npm run reparse` re-reads them at no cost |
| `page_passes` | 206 | which page has been read in which mode, so a run resumes |
| `pages` | 155 | the scanned sheets, with the span they cover and `spanSource` saying where that span came from |
| `documents` | 62 | logbook, `Ma vie`, and 60 web pages |
| `passages_fts` | — | FTS5 over the prose |

## `mcp-content.db` — 18 MB

**What is visible inside a photograph**, as opposed to recorded about it. Keyed
by `sha256`, because the corpus is immutable and each signal is a one-shot.
**No build deletes it**: it holds 43 GB of decoding work.

| Table | Rows | Holds |
|---|---|---|
| `ocr` | 41 913 | text read out of the image, with its language when the recogniser is confident |
| `visual` | 41 913 | perceptual hash for near-duplicates, and mean colour |
| `embeddings` | 0 | stage B, deliberately not started |
| `content_meta` | 0 | pass watermark |

## `dating.db` — 212 KB

**Proposals, never facts.** A date and a position inferred for the photographs
of 1998-2003 that have neither. Kept out of `mcp-index.db` so that a rebuild
cannot destroy them and an inference can never be mistaken for an EXIF reading.

| Table | Rows | Holds |
|---|---|---|
| `proposals` | 68 | date, position, the log entries it was interpolated between, and the width of the bracket |
| `unresolved` | 484 | why a photograph has none, and — for `several-visits` — the stays it could be |

A photograph is in one table or the other, never both.

`unresolved.reason` is one of five, measured 2026-08-28:

| Reason | Rows | Means |
|---|---|---|
| `several-visits` | 242 | the boat called at the place more than once that year; `candidates` holds the stays |
| `place-not-on-track` | 138 | the place is located and the boat never sailed into its box — the Maldives, France |
| `no-place-in-name` | 46 | nothing in the album name names anywhere the gazetteer knows |
| `not-a-stay` | 46 | the boat was there, logged too thinly to bracket — one or two fixes going by |
| `out-of-logbook-period` | 11 | the album's years lie outside 1998-2002 |

`candidates` is a JSON array of `{place, from, to, fixes}`, and NULL for every
reason but `several-visits`. It exists so that a doubt arrives with its options:
the interface offers the stays as buttons, and choosing one appends a `dating`
annotation on `target.type: 'album'` which the next pass reads as the window.

**Both tables are emptied and rewritten on every pass.** Upserting row by row
left 938 rows against the 495 the pass had written, 23 naming albums the cloud
hierarchy no longer had — a doubt nobody can act on, shown by the interface as
work.

---

## Joining across them

`photos.id` is minted by `build-index` and reassigned on every run. Anything
crossing a store boundary joins on **`cloudAssetId`** (the catalog's own id) or
on **`sha256`** for the content store.

```bash
W="/Volumes/OWC Envoy Ultra/Pictures/lightroom/work"
sqlite3 "$W/documents.db" \
  "ATTACH '$W/mcp-index.db' AS ix; ATTACH '$W/dating.db' AS dt; ATTACH '$W/mcp-content.db' AS ct;
   SELECT p.path, o.text FROM ix.photos p JOIN ct.ocr o USING(sha256) LIMIT 5;"
```

## Keeping this file current

Update it in the same change that alters a schema — a new table, a new column
that a reader would look for, a table that stops being written. Row counts carry
their measurement date; a stale count is worse than none. The `sqlite` skill in
`.claude/skills/` repeats the column lists for querying and must move with it.
