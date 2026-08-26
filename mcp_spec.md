# MCP server specification

Status: **specified, not implemented**. Written 2026-08-23, after Phase 1's export
and the Lightroom Classic import.

`mcp/` holds the implementation and nothing else — no `.md` files in that
directory. This file is the server's only document.

## Purpose

Give a model everything the photo library knows about a picture: who is in it,
where it was taken, when, which outing it belongs to, how it was rated and edited.
The library holds 42 910 photos, 351 named people, 679 folders and 89 030 album
memberships, and the value is in joining those rather than in any one of them.

## Which catalog it reads: both

Three stores describe the same photos, and each holds something the others do not.
The server reads all three and joins them, because dropping any one loses data the
purpose statement asks for.

| Source | What only it has |
|---|---|
| `Managed Catalog.mcat` (cloud) | Adobe aesthetics scores (42 514 photos), **all** 723 784 auto-tags with their 48–98 confidence, stacks, edit versions, `importSource.sha256` |
| `Managed Catalog.wfindex` (cloud) | `faces(faceId → personId)` — the only path from a face region to a name |
| `adobe_mcp.lrcat` (Classic) | Whatever the user changes from now on: ratings, keywords, collections, develop edits |
| `manifests/export.jsonl` | The join key: `assetId` ↔ absolute file path |

**The join key is the file path.** Phase 1's manifest maps every cloud `assetId` to
the exact path the file was written to, and Classic records that same path. Nothing
else links the two catalogs; there is no shared identifier.

Reading Classic alone would lose the aesthetics scores and 80 % of the auto-tags,
which never crossed the 70-confidence floor Phase 1 applied. Reading the cloud
catalog alone would miss every edit made in Classic from today on. Neither is
acceptable for a server whose job is to know as much as possible.

Precedence when the two disagree on the same field: **Classic wins**, because it
reflects what the user last did. The cloud catalog fills what Classic never had.

## Folder names carry meaning

Phase 1 wrote photos into `<Set>/<Album>/`, and the album names are not decoration —
they encode the date and the name of the outing. Measured across the 682 albums:

| Shape | Albums | Example |
|---|---|---|
| `YYYY-MM-DD <group>` | 351 | `2015-12-30 zoo` |
| no date | 137 | `Nico Iphone` |
| `YYYY-NN <group>` | 135 | `1999-07 Nans les Pins`, `2002-24 TCI` |
| `YYYY` alone | 47 | `1969` |
| `YYYY <group>` | 9 | `2015 champs de courses` |
| `YYYY-MM-DD` alone | 2 | |
| `YY-MM <group>` | 1 | |

So 545 of 682 albums (80 %) yield a date, and what follows it is the **group name** —
the outing, trip or event: `zoo`, `Nans les Pins`, `Kite posteLafayette`.

### The `YYYY-NN` ambiguity, and how to settle it

`1999-07 Nans les Pins` means July. `2002-24 TCI` cannot mean month 24. Of the 135
albums in this shape, 73 have `NN ≤ 12` and 62 have `NN` between 13 and 53 — so the
number alone is not enough, and guessing "month if ≤ 12" would mislabel an unknown
share of the 73.

**Settle it against the photos — but only when the photos can be trusted.** Half
this library is scanned film, and a scan carries the date it was scanned, not the
date it was taken: `1992-08 Empuria Brava` holds photos stamped **2013-12-29**.
Letting those dates vote rejected the month in **70 of 73** candidate albums, which
means the folder name a person wrote was being overruled by a scanner's clock.

So a capture date only gets a say when its **year matches the folder's**:

- same-year dates that agree → `folder-month`, confirmed
- same-year dates that disagree → the number is a week or trip number
- no same-year dates at all → the folder is the only witness, and `NN ≤ 12` is taken
  as a month, marked `folder-month-assumed`

Measured on this library: 7 confirmed, 57 assumed, 79 left as sequences — 64 albums
with a usable month, against 5 under the naive rule.

Parsing yields, per photo:

- `year`, `month`, `day` — from the folder when present, else from `captureDate`
- `group` — the album name with the date prefix stripped
- `albumPath` — `<Set>/<Album>` as written on disk
- `dateSource` — `folder-exact` / `folder-month` / `folder-year` / `capture-date`

The three synthetic buckets keep their meaning and must not be parsed as groups:
`_root/` (photo's only album is a root catch-all), `a_deplacer/<year>` (no user album
at all), and any album whose name yields no date.

## Derived index

Decoding 42 975 MessagePack payloads per request is not viable, and neither is
scanning a 514 MB Classic catalog. The server builds its own SQLite index and
rebuilds it incrementally.

```
photos(id, path, folder, albumPath, groupName, year, month, day, dateSource,
       captureDate, rating, flag, width, height, format, fileSize, sha256,
       aestheticsScore, cameraMake, cameraModel, lens, iso, aperture, shutter,
       focalLength, latitude, longitude, altitude, city, state, country, countryCode,
       sublocation, hasDevelop, cloudAssetId, classicImageId)
people(id, name, photoCount)
photo_people(photoId, personId, x, y, w, h)     -- normalized face box
albums(id, path, setName, albumName, groupName, year, month, dateSource, photoCount)
photo_albums(photoId, albumId)                   -- all 89 030 memberships
tags(id, name, kind)                             -- kind: user | ai | flag
photo_tags(photoId, tagId, confidence)           -- confidence null for user tags
photos_fts(path, groupName, albumPath, city, country, sublocation, people, tags)
```

`photos_fts` is FTS5 over the text a person would actually search by. `photo_tags`
keeps the auto-tag **confidence**, which Classic threw away — that is what makes
"my best beach photos" answerable rather than guessable.

Rebuild watermarks: `revs.sequence` for the cloud catalog, and Classic's
`Adobe_images.id_local` high-water mark plus the catalog file's mtime.

Both source catalogs are opened **read-only** and through SQLite's online backup API,
never directly: Lightroom and Lightroom Classic hold them in WAL mode while running,
and a plain read can see a torn database.

### The dating store

`work/dating.db` holds *proposals*, never facts: a date and position inferred
for a photograph from the ship's logbook, with the log entries that produced it
and the width of the bracket that bounds its error. `build-index` reads it
through a read-only handle exactly as it reads the content store, and never
writes into it. A proposed date must never become indistinguishable from an EXIF
reading.

`build-index` folds both tables in: `photo_proposals` and `photo_doubts`, keyed
by `photos.id` and joined on `cloudAssetId`, which the catalog assigns and no
rebuild reassigns. `search_photos` takes `doubt` — a reason, or `any`, or
`none` — and `get_photo` returns `proposal` and `doubt` as their own fields,
never merged into the photograph's own columns. `doubt` is about the pass and
not the camera: `hasGps: false` says no position was recorded, while
`doubt: 'album-not-in-logbook'` says the logbook never names the place.

Beside `proposals` the store holds `unresolved`, one row per photograph the pass
could not date, carrying the reason: `not-a-stay`, `album-not-in-logbook`,
`no-place-in-name`, `out-of-logbook-period`. A missing proposal on its own says
nothing — the reason is knowable only while the decision is being taken. A photo
appears in exactly one of the two tables. Both are derived and rebuilt by every
pass, so nothing hand-written belongs in either; corrections go to
`data/annotations/`.

## Tools

| Tool | Arguments | Returns |
|---|---|---|
| `search_photos` | any of: `text`, `inImage`, `year`, `month`, `dateFrom`/`dateTo`, `group`, `album`, `person`, `city`, `country`, `bbox`, `camera`, `lens`, `isoMin`/`isoMax`, `ratingMin`, `flag`, `tag`, `tagConfidenceMin`, `aestheticsMin`, `format`, `hasFaces`, `hasGps`, `doubt`; plus `limit`, `offset`, `sort` | paged photo summaries: id, path, date, group, album, people, place, rating |
| `get_photo` | `id` | everything the index holds for one photo, including face boxes, tag confidences, and — as their own fields — any `proposal` or `doubt` |
| `get_image` | `id`, `maxEdge` (default 1024) | base64 image — **from a preview or a downscaled render, never the original** |
| `list_people` | `q?`, `limit?` | named people with photo counts |
| `list_albums` | `set?`, `year?` | album tree with group names, dates and counts |
| `list_groups` | `year?` | distinct outing names with date ranges and counts |
| `list_places` | `level` (`city`/`state`/`country`) | places with counts |
| `stats` | `by` (`year`/`camera`/`lens`/`country`/`person`/`group`) | counts, plus duplicate detection over `sha256` |
| `find_duplicates` | `maxDistance?` (default 0), `limit?` | near-identical photos by Hamming distance over dHash; 2 284 pairs at distance 0, of which 975 are byte-identical |
| `timeline` | `granularity` (`year`/`month`), filters as `search_photos` | counts per bucket |

### `text` and `inImage` are different questions

`text` matches everywhere — path, outing, album, place, people, tags, title,
description, dominant colour. `inImage` matches **only what OCR read inside the
picture**.

The distinction is not cosmetic. `text: "recette"` returns 745 photos because
they sit in a folder named `Gigi Recettes`; `inImage: "recette"` returns the 69
that show the word. Both are right answers to different questions, so the caller
chooses rather than the server guessing.

For the same reason OCR has its **own FTS column**, separate from `caption`.
While the two shared one column, `inImage: "grey"` matched 24 056 photos — three
times the entire text-bearing corpus — because the dominant-colour word lived
there too, and a title like `M27 - Nébuleuse de l'haltère` made a photo with no
text at all answer a search for text in the image.

### Rules the tools follow

- **Read-only.** The server never writes to any Lightroom catalog or to any original
  file. It writes only its own index.
- **`get_image` never returns an original.** Originals reach 40 MB; a base64 payload
  of one would blow the context for no gain. Serve the Lightroom preview where one
  exists, otherwise downscale on demand and cache the result.
- **Every photo answer carries its path**, so a caller can act on the real file.
- **Confidence travels with AI tags.** A tag at 52 and a tag at 95 are not the same
  claim, and the server must not flatten them into one.
- **Absent is not zero.** 830 photos have no date, 24 907 have no GPS, 33 181 have no
  named face. Those fields come back null, never as a default that reads as data.

## Stack

TypeScript on Node, `@modelcontextprotocol/sdk`, stdio transport, strict mode, no
`any` outside the undocumented Adobe payloads. Vitest with colocated tests. The
`.mcat` decoding, the `wfindex` face join and the path-resolution rules are already
solved in `phase_1/extractor/src/catalog/` and `src/domain/` and should be extracted
rather than rewritten.

Layers, no skipping: `catalog/` (the only code that knows the source files exist) →
`index/` (build and query the derived SQLite) → `domain/` (photo, person, album,
group types and the folder-name parser) → `tools/` (MCP surface).

The folder-name parser and the `YYYY-NN` disambiguation are pure functions with unit
tests covering every shape in the table above — that is where a silent wrong answer
would be most expensive, because it would mislabel entire outings.

## Not in scope

Editing photos, writing to Lightroom, re-running Phase 1's export, generating new
renditions beyond downscaling for `get_image`, and anything that depends on Adobe's
cloud API being reachable. The server works entirely from local files.
