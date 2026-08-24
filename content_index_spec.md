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

## Signals

| Signal | Coverage | Cost | Answers |
|---|---|---|---|
| OCR text | ~100 % | ~40 min | Recipes, screenshots, prescriptions, documents, signs |
| Image embedding | 100 % | 1–3 h | "a red boat at sunset", "photos like this one" |
| dHash | 100 % | free | Near-duplicates |
| Dominant colour | 100 % | free | "the yellow ones" |
| Caption (VLM) | deferred | 12–36 h | Out of scope for this spec |

All four derive from **one decoded image**. Decoding dominates the cost, so the
pass decodes once and emits everything.

### OCR

macOS Vision, `VNRecognizeTextRequest`, `.accurate`, languages `fr-FR` then
`en-US`. Free, on-device, ~50 ms per image. Reached through a small Swift helper
that reads paths on stdin and writes one JSON line per image — the same
batching shape phase 1 uses for exiftool, for the same reason: process startup
costs more than the work.

`Gigi Recettes` alone is 726 photographed recipes. OCR is the highest
value-per-hour signal in this library.

### Embeddings

**Queries are written in French.** A monolingual English CLIP would answer them
badly. The model must be multilingual (candidates: `jina-clip-v2`,
`siglip2-base-patch16-224`), validated on a sample before the full run — see
Open questions.

Stored **int8-quantised with a per-vector scale**: 42 913 × 1024 dims = 44 MB,
against 176 MB in float32. The server loads the whole set into a typed array at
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
`work/raw-decoded/`, mirroring the relative path (~50 GB). The content pass and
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
`photos_fts.caption` column, which the schema already declares and never fills.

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

## Open questions

1. **Which multilingual embedding model.** `jina-clip-v2` (1024 dims,
   Matryoshka-truncatable) against `siglip2-base-patch16-224`. Decide by
   measuring recall on ~30 hand-written French queries over a 2 000-photo
   sample, not from benchmarks.
2. **Python sidecar or `transformers.js`.** Pure TS keeps one toolchain; Python
   is faster and has the models first. Resolve with the sample run in question 1.
3. **`.m4v` (40 files).** Skip, or embed a single extracted frame.
