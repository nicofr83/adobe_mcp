---
name: sqlite
description: Use when a question about this project's photos, logbook, dates, positions, OCR or transcriptions could be answered by reading a database — before grepping source, opening the MCP server, or asking the model. Covers where the SQLite stores are, what each table holds, and the joins that are easy to get wrong.
---

# Querying the project's SQLite stores

Every fact this project has derived is in one of four databases. Reading them
costs nothing. Rediscovering their shape by grepping source, or asking a model
what it thinks is in them, costs tokens and is often wrong.

All four live in one directory:

```bash
W="/Volumes/OWC Envoy Ultra/Pictures/lightroom/work"
```

Overridable by `LR_TARGET`; the default is repeated in
`packages/{documents,photo-index}/src/config.ts` and `packages/dating/src/cli.ts`.

## Which store holds what

| Store | Holds | Rebuilt by |
|---|---|---|
| `mcp-index.db` | `photos` `albums` `people` `tags` `photo_people` `photo_albums` `photo_tags` `photo_proposals` `photo_doubts` `photos_fts` | `npm run build-index` — **deletes and rewrites** |
| `documents.db` | `log_entries` `passages` `pages` `documents` `page_replies` `page_passes` | `npm run reparse` (free) · `npm run transcribe` (**costs API**) |
| `dating.db` | `proposals` `unresolved` | `npm run propose-dates` (free) |
| `mcp-content.db` | `ocr` `visual` `embeddings` | `npm run build-content` — resumable, never deletes |

## Columns

`photos` — `id cloudAssetId path folder albumPath groupName year month day
sequence dateSource captureDate rating flag format fileSize sha256 width height
aestheticsScore cameraMake cameraModel lens iso aperture shutter focalLength
latitude longitude altitude city state country countryCode sublocation title
description hasDevelop`

`log_entries` — `id pageId seq date time latitude longitude rawPosition
placeName heading wind baro engineHours remark fixConfidence remarkConfidence`

`pages` — `id documentId ordinal label imagePath region rotation width height
startAt endAt startLat startLon endLat endLon spanSource`

`passages` — `id documentId pageId ordinal text dateFrom dateTo confidence`

`proposals` — `photoId date dateSource latitude longitude positionSource
evidence spanHours confidence createdAt` · `unresolved` — `photoId albumPath
reason candidates createdAt` · `ocr` — `sha256 text lang blocks createdAt` · `visual` —
`sha256 dhash r g b colorName createdAt`

## Five things that are easy to get wrong

1. **`photos.id` is not stable.** `build-index` deletes the database and mints
   new row ids. Anything crossing a store boundary joins on **`cloudAssetId`**
   (or `sha256` for the content store). A query keyed by `photos.id` against
   `dating.db` silently answers about a different photograph.
2. **Open read-only, always.** `sqlite3 -readonly`, or `ATTACH` a second store
   onto a read-only handle. The catalogs (`*.mcat`, `*.lrcat`) are Lightroom's
   and must never be written.
3. **Positions are degrees and minutes.** `14.43.9N` is 14°43.9′. `log_entries`
   stores them already converted to signed decimal degrees — don't convert twice.
4. **A photograph is in `proposals` or `unresolved`, never both.** The dating
   pass reconciles them before writing, and empties both tables first — every
   row you read is from the last run, never a survivor of an earlier one.
5. **`unresolved.reason` `several-visits` carries `candidates`**, a JSON array
   of `{place, from, to, fixes}`: the stays the album could be. Every other
   reason leaves it NULL.

## Queries worth keeping

```bash
# The undated photographs, with the reason and the file on disk.
sqlite3 "$W/dating.db" "ATTACH '$W/mcp-index.db' AS ix;
  SELECT u.reason, u.albumPath, p.path
    FROM unresolved u JOIN ix.photos p ON p.cloudAssetId = u.photoId
   ORDER BY u.albumPath;"

# Where the boat was, inside a bounding box — the reliable way to date an album.
sqlite3 "$W/documents.db" "
  SELECT date, time, round(latitude,3), round(longitude,3),
         substr(coalesce(placeName,'')||' '||coalesce(remark,''),1,60)
    FROM log_entries
   WHERE latitude BETWEEN 13.65 AND 14.15 AND longitude BETWEEN -61.15 AND -60.8
   ORDER BY date;"

# Full-text over paths, albums, people, tags, captions and OCR.
sqlite3 "$W/mcp-index.db" "
  SELECT p.path FROM photos_fts f JOIN photos p ON p.id = f.rowid
   WHERE photos_fts MATCH 'ocr : \"recette\"*' LIMIT 20;"

# What a page of a scanned document actually says.
sqlite3 "$W/documents.db" "
  SELECT ordinal, text FROM passages WHERE pageId='ma-vie/p012' ORDER BY ordinal;"
```

## Before trusting a number

Ask the table for its own extremes. Three silent misreadings in this project's
positions were found that way and none by reading code — latitude ran to 556°,
a page spanned three years, one date carried 45 entries from seven pages.

```bash
sqlite3 "$W/documents.db" "
  SELECT min(latitude), max(latitude), min(longitude), max(longitude) FROM log_entries;
  SELECT date, count(*) n FROM log_entries GROUP BY date ORDER BY n DESC LIMIT 5;"
```
