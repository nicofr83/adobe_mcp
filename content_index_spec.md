# Content index specification

Indexing the **visual content** of the exported photo library, so the MCP server
can answer questions no metadata field can: what is in the picture, what text it
carries, which photos look alike.

Companion to `mcp_spec.md`, which specifies the server itself. This document
specifies only the derived content layer.

## Why a second database

`work/mcp-index.db` is **disposable**: `npm run build-index` deletes and recreates
it on every run. Content signals cost hours of compute. They must not live in a
file that is routinely thrown away.

So: a second SQLite file, `work/mcp-content.db`, **never deleted by any build**.
`build-index` attaches it read-only and joins.

## Why `sha256` is the key

The corpus is immutable. Photos already exported are never modified or removed;
the only change is **new photos appearing in a subfolder of `originals/_root/`**.

That makes every content signal a permanent fact about a byte sequence, not about
a path. Keying on `sha256` — already present on `photos` and in
`manifests/export.jsonl` — means:

- a re-export, a rename or a folder move costs nothing;
- catching up is an anti-join: the `sha256` values in the index that are absent
  from the content store;
- a duplicate file is computed once and serves both rows.

One exception, for raw only. The pass reads the pre-decoded PNG when it exists
and the original raw otherwise; the two demosaics disagree slightly — 7 bits of
dHash and one unit per channel on a measured CR2 — so a raw's row depends on
which decode produced it, not on its bytes alone. It only matters across time,
since two copies of one file share a `sha256` and are computed once. All 766
raws here have their PNG, so no stored row came from the fallback.

## Signals

| Signal | Coverage | Cost | Answers |
|---|---|---|---|
| OCR text | 15 % carry text | ~55 min | Prescriptions, screenshots, signs, recipes, capture notes |
| Image embedding | 100 % | 1–3 h | "a red boat at sunset", "photos like this one" |
| dHash | 100 % | free | Near-duplicates |
| Dominant colour | 100 % | free | "the yellow ones" — for the 39 % that have one |
| Caption (VLM) | deferred | 12–36 h | Out of scope for this spec |

All four derive from **one decoded image**. Decoding dominates the cost, so the
pass decodes once and emits everything.

The colour is the **mean** of the image, then named by hue. Measured over the
41 913 rows: 60.6 % have max(r,g,b) − min(r,g,b) < 25 and come out grey, white or
black. That is a property of photographs, not a defect — a beach at midday
averages to beige — but it means colour is a weak filter that works well on the
minority of photos genuinely dominated by one hue, and says nothing about the
rest. It is not a palette and cannot answer "photos containing red".

### OCR

macOS Vision, `VNRecognizeTextRequest`, `.accurate`, languages `fr-FR` then
`en-US`. Free, on-device, ~79 ms per image. Reached through a small Swift helper
that reads paths on stdin and writes one JSON line per image — the same
batching shape phase 1 uses for exiftool, for the same reason: process startup
costs more than the work.

Measured 2026-08-24 on 120 random photos through the compiled helper: 120/120
decoded at **12.6 photos/s** (~55 min for the 41 953 distinct `sha256`), **15 %
carry some text, 6 % carry 25 characters or more** — roughly 6 300 and 2 500
photos. Prescriptions, screenshots, signs, written recipes, and astrophotography
capture notes (`Pelican Nebula - 2min - 47ºN 3ºW - NOV. 28 2022`) — things no
metadata field in this library holds.

Note the album `Gigi Recettes` is mostly photographs of *dishes*, not of written
recipes; an earlier draft of this spec claimed otherwise without measuring.

### Embeddings

**Queries are written in English, occasionally in French** — for words the user
does not reach for often. So the model must be genuinely good in English and
must not fail outright on a French query.

**Decided: `jinaai/jina-clip-v2`.** 1024 dims, 89 languages, competitive in
English rather than trading English quality away for coverage. Speed does not
decide this: indexing is one-shot and both candidates finish in under an hour on
this corpus. Two costs, both acceptable here: it needs `trust_remote_code=True`,
and its licence is non-commercial, which fits a personal library.

Its Matryoshka training also means the 1024 dims can later be truncated to 512
without re-indexing, if memory ever matters. It will not at 44 MB.

Fallback if a sample check disappoints: `google/siglip2-base-patch16-224` —
Apache-2.0, no remote code, weaker on French. Only `MODEL` changes.

Stored **int8-quantised with a per-vector scale**: 41 953 distinct photos ×
1024 dims = 43 MB, against 172 MB in float32. The server loads the whole set into a typed array at
startup.

**No ANN index.** At 43 k vectors a full scan is a few milliseconds, and brute
force removes the hard part of the problem: filters compose exactly. The server
filters in SQL first (`year`, `person`, `country`, `ratingMin`…), then scores
only the surviving ids. An HNSW index would have forced approximate
pre-filtering or over-fetching, for no gain at this size.

The store records `model` and `dim` per row, so changing models is detectable
and re-indexable per photo rather than all-or-nothing.

### Decoding

`sips` decodes **CR2, ORF and DNG natively** — 16-bit RGB, sRGB, ~0.3 s for
12 MP. The `UNSUPPORTED` list in `mcp/src/tools/image.ts` is wrong and blocks
766 photos from `get_image` for no reason.

All 766 raw originals are pre-decoded once to **lossless 16-bit PNG** under
`work/raw-decoded/`, mirroring the relative path — 43 GB measured. The content pass and
`get_image` read those instead of paying the raw decode repeatedly.

Note: a decoded PNG holds *less* information than its CR2 — it bakes in Apple's
demosaic and white balance. The raws stay the archive; the PNGs are a
consumption format.

Nothing is ever written inside `originals/`. Lightroom Classic must not see
these files.

## Schema

```sql
-- work/mcp-content.db — persistent, never dropped by a build.

CREATE TABLE IF NOT EXISTS embeddings(
  sha256    TEXT PRIMARY KEY,
  model     TEXT NOT NULL,
  dim       INTEGER NOT NULL,
  scale     REAL NOT NULL,      -- int8 value * scale = float value
  vec       BLOB NOT NULL,      -- dim bytes, signed
  createdAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ocr(
  sha256    TEXT PRIMARY KEY,
  text      TEXT NOT NULL,      -- '' when the image carries no text
  lang      TEXT,
  blocks    INTEGER NOT NULL,
  createdAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS visual(
  sha256    TEXT PRIMARY KEY,
  dhash     INTEGER NOT NULL,   -- 64-bit difference hash
  r INTEGER NOT NULL, g INTEGER NOT NULL, b INTEGER NOT NULL,
  colorName TEXT NOT NULL,
  createdAt TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS visual_dhash ON visual(dhash);

CREATE TABLE IF NOT EXISTS content_meta(key TEXT PRIMARY KEY, value TEXT);
```

## Server surface

`search_photos` gains three parameters rather than growing a rival tool — a
separate semantic tool would stop filters from composing and force the model to
choose between them.

```ts
search_photos({
  ...existing filters,
  describe?:   string,   // semantic query; filters are applied BEFORE scoring
  similarTo?:  number,   // photo id — "more like this one"
  sort?: 'date' | 'rating' | 'aesthetics' | 'path' | 'relevance',
})
```

`text` additionally matches OCR content through the existing
`photos_fts.caption` column. That column is **not** empty — it already carries
each photo's title and description from the cloud catalog. OCR text and colour
are appended to those, never substituted for them; replacing the column would
silently regress title and description search.

One new tool:

```ts
find_duplicates({ maxDistance?: number, limit?: number })
  // Hamming distance over dhash; 0 = identical framing.
```

## Commands

```
npm run build-content              # the expensive pass; resumable, skips known sha256
npm run build-content -- --force   # recompute everything
npm run build-index                # unchanged, now attaches mcp-content.db
```

## Constraints

- The server stays **TypeScript only**. Python is permitted in the offline
  indexer, which runs once and never at serve time.
- TypeScript strict, no `any` outside external untyped data.
- Tests colocated (`foo.ts` → `foo.test.ts`), Vitest.
- The cloud bundle stays read-only. `originals/` stays untouched.
- `build-content` must be safe to kill and restart at any point.

## Resolved

- **Embedding model** — `jinaai/jina-clip-v2`, see above.
- **Python sidecar or `transformers.js`** — Python. `jina-clip-v2` ships its
  code with the weights and needs `trust_remote_code`, which `transformers.js`
  cannot run. The sidecar is offline-only and never loads in the server, so the
  server stays pure TypeScript either way.

- **`.m4v` (40 files)** — skipped. 40 files out of 42 913, and one extracted
  frame represents a clip badly. They stay findable by date, album, place and
  person, as they are today.

## Delivery order

Two stages, because the second one's value is only knowable after living with
the first.

**Stage A — OCR, duplicates, raw rendering.** No Python, roughly an hour of
compute. Delivers searchable text inside images, near-duplicate detection, and
`get_image` on raw photos.

**Stage B — embeddings.** Semantic and similarity search. Started once stage A
has been used for long enough to know what it fails to find.
