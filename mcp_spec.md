# MCP server specification

Status: **ON HOLD**. Paused 2026-08-23 by decision — the server gets defined once
Phase 1 is running, because Phase 1 determines what the server reads.

`mcp/` holds the implementation and nothing else. No `.md` files in that
directory; this file is the MCP's only document.

## Why it is paused

The server's data source is the open question, and Phase 1 answers it:

- **`Managed Catalog.mcat`** (cloud) — already reverse-engineered, see
  `CLAUDE.md`. Carries data Lightroom Classic never receives: Adobe's AI
  `autoTags` (29 127 assets), `aesthetics` scores (42 514), reverse-geocoded
  place names (18 308), face regions (16 036). Undocumented and free to change
  under any Lightroom update.
- **`adobe_mcp.lrcat`** (Classic) — relational SQLite, a well-known schema,
  real file paths, folders and collections. Exists only once Phase 1 completes,
  and holds only what Phase 1 managed to carry across.
- **Both**, behind one interface with two adapters.

Deciding now would mean guessing at how much of the cloud's metadata actually
survives into Classic. Step 4 of Phase 1 measures exactly that, and the answer
picks the source.

## Settled already

- **Stack**: TypeScript on Node, `@modelcontextprotocol/sdk`, stdio transport,
  strict mode, Vitest with colocated tests.
- **Read-only.** The server never writes to any Lightroom catalog or to any
  original file.
- **Capabilities requested**, from the earlier scoping:
  - metadata search — date range, camera, lens, ISO/aperture/exposure, place,
    GPS bounding box, rating, flag, keyword, AI tag, album, person;
  - image return — base64 for the model, from a **downscaled preview or proxy**,
    never a 40 MB original;
  - file paths — absolute paths without the bytes;
  - stats and aggregates — counts by year, camera, lens, place, and duplicate
    detection via `importSource.sha256`.

## Architectural constraint carried forward

Whatever the source, decoding it per request is not viable — 42 825 MessagePack
blobs, or a 1.6 GB catalog, on every call. The server builds a **derived SQLite
index**: relational tables plus FTS5 over keywords, AI tags and place names,
rebuilt incrementally against a watermark (`revs.sequence` for the cloud
catalog, `Adobe_images.id_local` / modification time for Classic).

The source catalog stays strictly read-only, and is snapshotted rather than
opened live, because Lightroom holds it with WAL journaling while running.

## Next step

Resume this document after Phase 1 step 4 (sample validation), when it is known
which metadata actually survives into Lightroom Classic.
