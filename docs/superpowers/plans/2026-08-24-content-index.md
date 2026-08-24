# Content Index Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the MCP server semantic search, OCR search and near-duplicate detection over the 42 913 exported photos, backed by a persistent derived database that expensive compute is never thrown away from.

**Architecture:** One decode pass produces four signals per photo (OCR text, 224 px thumbnail, dHash, dominant colour); a Python sidecar turns the thumbnails into int8 embeddings. Everything is keyed by `sha256` and stored in `work/mcp-content.db`, a file no build ever deletes. `build-index` attaches it and joins; the server loads all vectors into a typed array at startup and does exact brute-force k-NN after SQL filtering.

**Tech Stack:** TypeScript strict + Vitest + better-sqlite3 (server and orchestration), Swift + Vision + Core Image (decode, OCR, hashing), Python (embeddings only, offline).

**Spec:** `content_index_spec.md`

## Global Constraints

- The MCP server is **TypeScript only**. Python runs in the offline indexer, never at serve time.
- TypeScript strict, no `any` outside external untyped data. Explicit return types on exported functions.
- Tests colocated: `foo.ts` → `foo.test.ts`. Vitest. Run with `npm test` from `mcp/`.
- `work/mcp-content.db` is **never dropped**. Only `work/mcp-index.db` is rebuilt.
- Nothing is ever written under `originals/`. Lightroom Classic must not see derived files.
- Every long-running command is killable and resumable: progress is a committed row, never an in-memory tally.
- Conventional commits, English. Work on a branch, never commit to `main` without asking.
- Compiled helpers live in `mcp/tools/`, build outputs in `mcp/tools/bin/` (gitignored).

## Delivery order

Task numbers are stable; they are grouped, not reordered.

**Stage A — build now:** Tasks 1, 2, 3, 4, 5, 7, 10, 11, 12. No Python, no
embeddings. Delivers OCR search, near-duplicate detection and raw rendering.

**Stage B — after living with stage A:** Tasks 6, 8, 9. Embeddings, semantic
search, similarity. Deferred on purpose: what stage A fails to find is the only
honest input to whether stage B is worth its hours.

Stage A tasks must not import anything from stage B. Task 7 fills
`photos_fts.caption` from OCR and colour alone; Task 12 documents only what
stage A shipped.

## Prerequisites (already done)

- All 766 raw originals (`cr2`, `orf`, `dng`) are decoded to lossless 16-bit PNG under
  `work/raw-decoded/`, mirroring the relative path under `originals/`.
- `sips` decodes CR2/ORF/DNG natively; the `UNSUPPORTED` set in `mcp/src/tools/image.ts`
  is wrong. Task 11 fixes it.

---

### Task 1: Content store

The persistent database. Everything else writes through this module.

**Files:**
- Create: `mcp/src/content/schema.ts`
- Create: `mcp/src/content/store.ts`
- Test: `mcp/src/content/store.test.ts`

**Interfaces:**
- Consumes: `loadConfig`, `paths` from `mcp/src/config.ts`
- Produces:
  - `CONTENT_SCHEMA: string`
  - `openContentStore(path: string): Database.Database`
  - `putOcr(db, row: OcrRow): void`, `putVisual(db, row: VisualRow): void`, `putEmbedding(db, row: EmbeddingRow): void`
  - `knownShas(db, table: 'ocr' | 'visual' | 'embeddings'): Set<string>`
  - types `OcrRow { sha256, text, lang, blocks }`, `VisualRow { sha256, dhash: bigint, r, g, b, colorName }`, `EmbeddingRow { sha256, model, dim, scale, vec: Buffer }`

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/content/store.test.ts
import { describe, expect, it } from 'vitest';
import { knownShas, openContentStore, putEmbedding, putOcr, putVisual } from './store.ts';

describe('content store', () => {
  it('round-trips every signal and reports what it already knows', () => {
    const db = openContentStore(':memory:');

    putOcr(db, { sha256: 'aa', text: 'crème fraîche', lang: 'fr-FR', blocks: 2 });
    putVisual(db, { sha256: 'aa', dhash: 0x0f0f0f0f0f0f0f0fn, r: 12, g: 34, b: 56, colorName: 'navy' });
    putEmbedding(db, { sha256: 'aa', model: 'jina-clip-v2', dim: 4, scale: 0.01, vec: Buffer.from([1, -2, 3, -4]) });

    expect(knownShas(db, 'ocr')).toEqual(new Set(['aa']));
    expect(knownShas(db, 'embeddings')).toEqual(new Set(['aa']));

    const row = db.prepare('SELECT text, lang FROM ocr WHERE sha256 = ?').get('aa');
    expect(row).toEqual({ text: 'crème fraîche', lang: 'fr-FR' });

    // dhash is a 64-bit value: it must survive as a bigint, not lose precision as a double.
    const visual = db.prepare('SELECT dhash FROM visual WHERE sha256 = ?').safeIntegers().get('aa');
    expect(visual).toEqual({ dhash: 0x0f0f0f0f0f0f0f0fn });
  });

  it('overwrites a signal recomputed with a new model', () => {
    const db = openContentStore(':memory:');
    putEmbedding(db, { sha256: 'bb', model: 'old', dim: 2, scale: 1, vec: Buffer.from([1, 2]) });
    putEmbedding(db, { sha256: 'bb', model: 'new', dim: 2, scale: 1, vec: Buffer.from([3, 4]) });

    const row = db.prepare('SELECT model FROM embeddings WHERE sha256 = ?').get('bb');
    expect(row).toEqual({ model: 'new' });
    expect(db.prepare('SELECT count(*) c FROM embeddings').get()).toEqual({ c: 1 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/content/store.test.ts`
Expected: FAIL — `Failed to resolve import "./store.ts"`

- [ ] **Step 3: Write the schema**

```ts
// mcp/src/content/schema.ts

/**
 * The content store is keyed by `sha256`, never by path.
 *
 * The corpus is immutable — exported photos are never edited, only new ones
 * appear under `originals/_root/`. So every row here is a permanent fact about a
 * byte sequence: a re-export, a rename or a folder move costs nothing, and a
 * duplicated file is computed once and serves both rows.
 */
export const CONTENT_SCHEMA = `
CREATE TABLE IF NOT EXISTS embeddings(
  sha256    TEXT PRIMARY KEY,
  model     TEXT NOT NULL,
  dim       INTEGER NOT NULL,
  scale     REAL NOT NULL,
  vec       BLOB NOT NULL,
  createdAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ocr(
  sha256    TEXT PRIMARY KEY,
  text      TEXT NOT NULL,
  lang      TEXT,
  blocks    INTEGER NOT NULL,
  createdAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS visual(
  sha256    TEXT PRIMARY KEY,
  dhash     INTEGER NOT NULL,
  r         INTEGER NOT NULL,
  g         INTEGER NOT NULL,
  b         INTEGER NOT NULL,
  colorName TEXT NOT NULL,
  createdAt TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS visual_dhash ON visual(dhash);

CREATE TABLE IF NOT EXISTS content_meta(key TEXT PRIMARY KEY, value TEXT);
`;
```

- [ ] **Step 4: Write the store**

```ts
// mcp/src/content/store.ts
import Database from 'better-sqlite3';
import { CONTENT_SCHEMA } from './schema.ts';

export interface OcrRow {
  readonly sha256: string;
  readonly text: string;
  readonly lang: string | null;
  readonly blocks: number;
}

export interface VisualRow {
  readonly sha256: string;
  readonly dhash: bigint;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly colorName: string;
}

export interface EmbeddingRow {
  readonly sha256: string;
  readonly model: string;
  readonly dim: number;
  readonly scale: number;
  readonly vec: Buffer;
}

export function openContentStore(path: string): Database.Database {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(CONTENT_SCHEMA);
  return db;
}

const now = (): string => new Date().toISOString();

export function putOcr(db: Database.Database, row: OcrRow): void {
  db.prepare(
    `INSERT INTO ocr(sha256, text, lang, blocks, createdAt) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(sha256) DO UPDATE SET text = excluded.text, lang = excluded.lang,
         blocks = excluded.blocks, createdAt = excluded.createdAt`,
  ).run(row.sha256, row.text, row.lang, row.blocks, now());
}

export function putVisual(db: Database.Database, row: VisualRow): void {
  db.prepare(
    `INSERT INTO visual(sha256, dhash, r, g, b, colorName, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sha256) DO UPDATE SET dhash = excluded.dhash, r = excluded.r, g = excluded.g,
         b = excluded.b, colorName = excluded.colorName, createdAt = excluded.createdAt`,
  ).run(row.sha256, row.dhash, row.r, row.g, row.b, row.colorName, now());
}

export function putEmbedding(db: Database.Database, row: EmbeddingRow): void {
  db.prepare(
    `INSERT INTO embeddings(sha256, model, dim, scale, vec, createdAt) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(sha256) DO UPDATE SET model = excluded.model, dim = excluded.dim,
         scale = excluded.scale, vec = excluded.vec, createdAt = excluded.createdAt`,
  ).run(row.sha256, row.model, row.dim, row.scale, row.vec, now());
}

export function knownShas(
  db: Database.Database,
  table: 'ocr' | 'visual' | 'embeddings',
): Set<string> {
  const rows = db.prepare(`SELECT sha256 FROM ${table}`).pluck().all() as string[];
  return new Set(rows);
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd mcp && npx vitest run src/content/store.test.ts`
Expected: PASS, 2 tests

- [ ] **Step 6: Add the store path to config**

Modify `mcp/src/config.ts` — add to the `paths` object:

```ts
  contentDb: (c: Config): string => path.join(c.targetRoot, 'work', 'mcp-content.db'),
  rawDecoded: (c: Config): string => path.join(c.targetRoot, 'work', 'raw-decoded'),
  thumbScratch: (c: Config): string => path.join(c.targetRoot, 'work', 'content-thumbs'),
```

- [ ] **Step 7: Commit**

```bash
git add mcp/src/content/schema.ts mcp/src/content/store.ts mcp/src/content/store.test.ts mcp/src/config.ts
git commit -m "feat(content): persistent content store keyed by sha256"
```

---

### Task 2: Decode source resolution

Which file the decoder should actually open for a given photo. Raw originals were pre-decoded to PNG; everything else is read directly.

**Files:**
- Create: `mcp/src/content/source.ts`
- Test: `mcp/src/content/source.test.ts`

**Interfaces:**
- Produces: `RAW_FORMATS: ReadonlySet<string>`, `decodeSource(photoPath: string, originalsRoot: string, rawDecodedRoot: string): string | null`

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/content/source.test.ts
import { describe, expect, it } from 'vitest';
import { decodeSource } from './source.ts';

const ORIGINALS = '/vol/lightroom/originals';
const DECODED = '/vol/lightroom/work/raw-decoded';

describe('decodeSource', () => {
  it('reads a jpeg straight from the export', () => {
    expect(decodeSource(`${ORIGINALS}/2019/trip/a.jpg`, ORIGINALS, DECODED))
      .toBe(`${ORIGINALS}/2019/trip/a.jpg`);
  });

  it('redirects a raw file to its pre-decoded png, preserving the relative path', () => {
    expect(decodeSource(`${ORIGINALS}/2013/nans/IMG_1615.CR2`, ORIGINALS, DECODED))
      .toBe(`${DECODED}/2013/nans/IMG_1615.png`);
  });

  it('matches the raw extension case-insensitively', () => {
    expect(decodeSource(`${ORIGINALS}/a/b.cr2`, ORIGINALS, DECODED)).toBe(`${DECODED}/a/b.png`);
  });

  it('refuses video, which this pass does not handle', () => {
    expect(decodeSource(`${ORIGINALS}/a/clip.m4v`, ORIGINALS, DECODED)).toBeNull();
  });

  it('refuses a path outside the export root rather than guessing', () => {
    expect(decodeSource('/elsewhere/a.jpg', ORIGINALS, DECODED)).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/content/source.test.ts`
Expected: FAIL — cannot resolve `./source.ts`

- [ ] **Step 3: Write the implementation**

```ts
// mcp/src/content/source.ts
import path from 'node:path';

/** Formats pre-decoded to 16-bit PNG under `work/raw-decoded/`. */
export const RAW_FORMATS: ReadonlySet<string> = new Set(['cr2', 'cr3', 'nef', 'arw', 'orf', 'raf', 'rw2', 'pef', 'srw', 'dng']);

/** Formats this pass has no pixels for. */
const VIDEO_FORMATS: ReadonlySet<string> = new Set(['m4v', 'mov', 'mp4', 'avi']);

/**
 * The file to open for a photo, or null when there is nothing to decode.
 *
 * Raw originals cost ~0.3 s each to demosaic, so they were decoded once to
 * lossless PNG. Redirecting here means the rest of the pipeline never learns
 * that raw exists.
 */
export function decodeSource(
  photoPath: string,
  originalsRoot: string,
  rawDecodedRoot: string,
): string | null {
  const relative = path.relative(originalsRoot, photoPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;

  const format = path.extname(photoPath).slice(1).toLowerCase();
  if (VIDEO_FORMATS.has(format)) return null;
  if (!RAW_FORMATS.has(format)) return photoPath;

  const withoutExtension = relative.slice(0, relative.length - path.extname(relative).length);
  return path.join(rawDecodedRoot, `${withoutExtension}.png`);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd mcp && npx vitest run src/content/source.test.ts`
Expected: PASS, 5 tests

- [ ] **Step 5: Commit**

```bash
git add mcp/src/content/source.ts mcp/src/content/source.test.ts
git commit -m "feat(content): resolve the decodable source for each photo"
```

---

### Task 3: Swift content helper

One process decodes, resizes, OCRs and hashes. Node never touches pixels — shelling out per image would cost an hour of process startup across the library, the same reason phase 1 batches exiftool.

**Files:**
- Create: `mcp/tools/contentpass.swift`
- Create: `mcp/tools/build.sh`
- Modify: `mcp/.gitignore` (create if absent)

**Interfaces:**
- Produces: a binary at `mcp/tools/bin/contentpass` reading one JSON request per line on stdin and writing one JSON response per line on stdout:
  - request: `{"path":"/abs/src","thumb":"/abs/out.jpg"}`
  - response: `{"ok":true,"ocr":"…","lang":"fr-FR","blocks":3,"dhash":"0f0f0f0f0f0f0f0f","r":12,"g":34,"b":56}`
  - failure: `{"ok":false,"error":"…"}`

- [ ] **Step 1: Write the Swift helper**

```swift
// mcp/tools/contentpass.swift
// Decode once, emit everything. Reads one JSON request per line, writes one per line.
import Foundation
import CoreImage
import Vision

struct Request: Decodable { let path: String; let thumb: String }

let ciContext = CIContext(options: [.useSoftwareRenderer: false])

/// Renders to a fixed-size RGBA buffer. `width` * `height` * 4 bytes, row-major.
func render(_ image: CIImage, width: Int, height: Int) -> [UInt8]? {
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
    let scaled = image.transformed(by: CGAffineTransform(
        scaleX: CGFloat(width) / image.extent.width,
        y: CGFloat(height) / image.extent.height))
    bytes.withUnsafeMutableBytes { raw in
        ciContext.render(scaled,
                         toBitmap: raw.baseAddress!,
                         rowBytes: width * 4,
                         bounds: CGRect(x: 0, y: 0, width: width, height: height),
                         format: .RGBA8,
                         colorSpace: space)
    }
    return bytes
}

/// 64-bit difference hash: 9x8 greyscale, one bit per horizontal neighbour comparison.
func dhash(_ image: CIImage) -> UInt64 {
    guard let px = render(image, width: 9, height: 8) else { return 0 }
    var hash: UInt64 = 0
    var bit = 0
    for y in 0..<8 {
        for x in 0..<8 {
            let l = { (i: Int) -> Int in
                let o = (y * 9 + i) * 4
                return Int(px[o]) * 299 + Int(px[o + 1]) * 587 + Int(px[o + 2]) * 114
            }
            if l(x) > l(x + 1) { hash |= (1 << UInt64(bit)) }
            bit += 1
        }
    }
    return hash
}

/// Mean colour of the 32x32 render — cheap, stable, and enough to answer "the yellow ones".
func dominant(_ image: CIImage) -> (Int, Int, Int) {
    guard let px = render(image, width: 32, height: 32) else { return (0, 0, 0) }
    var r = 0, g = 0, b = 0
    for i in stride(from: 0, to: px.count, by: 4) {
        r += Int(px[i]); g += Int(px[i + 1]); b += Int(px[i + 2])
    }
    let n = px.count / 4
    return (r / n, g / n, b / n)
}

func ocr(_ image: CIImage) -> (String, String?, Int) {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["fr-FR", "en-US"]
    request.usesLanguageCorrection = true
    let handler = VNImageRequestHandler(ciImage: image, options: [:])
    guard (try? handler.perform([request])) != nil,
          let results = request.results, !results.isEmpty else { return ("", nil, 0) }
    let lines = results.compactMap { $0.topCandidates(1).first?.string }
    return (lines.joined(separator: "\n"), lines.isEmpty ? nil : "fr-FR", lines.count)
}

func writeThumb(_ image: CIImage, to path: String) -> Bool {
    let side: CGFloat = 224
    let scale = side / max(image.extent.width, image.extent.height)
    let scaled = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return false }
    let url = URL(fileURLWithPath: path)
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(),
                                             withIntermediateDirectories: true)
    return (try? ciContext.writeJPEGRepresentation(
        of: scaled, to: url, colorSpace: space,
        options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.92]
    )) != nil
}

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    fflush(stdout)
}

while let line = readLine(strippingNewline: true) {
    guard let data = line.data(using: .utf8),
          let request = try? JSONDecoder().decode(Request.self, from: data) else {
        emit(["ok": false, "error": "bad request"]); continue
    }
    guard let image = CIImage(contentsOf: URL(fileURLWithPath: request.path)) else {
        emit(["ok": false, "error": "cannot decode \(request.path)"]); continue
    }
    let (text, lang, blocks) = ocr(image)
    let (r, g, b) = dominant(image)
    guard writeThumb(image, to: request.thumb) else {
        emit(["ok": false, "error": "cannot write thumb"]); continue
    }
    emit(["ok": true, "ocr": text, "lang": lang as Any, "blocks": blocks,
          "dhash": String(format: "%016llx", dhash(image)), "r": r, "g": g, "b": b])
}
```

- [ ] **Step 2: Write the build script**

```bash
# mcp/tools/build.sh
#!/bin/sh
# Compiles the content helper. Run once; the binary is gitignored.
set -e
cd "$(dirname "$0")"
mkdir -p bin
swiftc -O -o bin/contentpass contentpass.swift \
  -framework CoreImage -framework Vision -framework Foundation
echo "built tools/bin/contentpass"
```

- [ ] **Step 3: Build it and verify it runs**

```bash
chmod +x mcp/tools/build.sh && mcp/tools/build.sh
printf '{"path":"/Volumes/OWC Envoy Ultra/Pictures/lightroom/originals/_root/Gigi Recettes/%s","thumb":"/tmp/t.jpg"}\n' \
  "$(ls "/Volumes/OWC Envoy Ultra/Pictures/lightroom/originals/_root/Gigi Recettes" | grep -iv xmp | head -1)" \
  | mcp/tools/bin/contentpass
```

Expected: one JSON line with `"ok":true`, a non-empty `"ocr"` (it is a photographed recipe), a 16-hex-character `dhash`, and `/tmp/t.jpg` existing at 224 px on its long edge.

- [ ] **Step 4: Ignore the build output**

Append to `mcp/.gitignore`:

```
tools/bin/
```

- [ ] **Step 5: Commit**

```bash
git add mcp/tools/contentpass.swift mcp/tools/build.sh mcp/.gitignore
git commit -m "feat(content): swift helper decoding, OCR-ing and hashing in one pass"
```

---

### Task 4: Helper driver

Keeps one `contentpass` process alive and turns its lines back into typed rows.

**Files:**
- Create: `mcp/src/content/pass.ts`
- Test: `mcp/src/content/pass.test.ts`

**Interfaces:**
- Consumes: `OcrRow`, `VisualRow` from `./store.ts`
- Produces: `parsePassLine(line: string): PassResult`, `colorName(r: number, g: number, b: number): string`, `ContentPass` class with `run(path: string, thumb: string): Promise<PassResult>` and `close(): void`
- `PassResult = { ok: true; ocr: string; lang: string | null; blocks: number; dhash: bigint; r: number; g: number; b: number } | { ok: false; error: string }`

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/content/pass.test.ts
import { describe, expect, it } from 'vitest';
import { colorName, parsePassLine } from './pass.ts';

describe('parsePassLine', () => {
  it('reads a success line, keeping dhash as a 64-bit value', () => {
    const result = parsePassLine(
      '{"ok":true,"ocr":"250 g de farine","lang":"fr-FR","blocks":2,"dhash":"ff00ff00ff00ff00","r":200,"g":180,"b":40}',
    );
    expect(result).toEqual({
      ok: true, ocr: '250 g de farine', lang: 'fr-FR', blocks: 2,
      dhash: 0xff00ff00ff00ff00n, r: 200, g: 180, b: 40,
    });
  });

  it('reads a failure line', () => {
    expect(parsePassLine('{"ok":false,"error":"cannot decode"}'))
      .toEqual({ ok: false, error: 'cannot decode' });
  });

  it('turns garbage into a failure rather than throwing', () => {
    const result = parsePassLine('not json');
    expect(result.ok).toBe(false);
  });

  it('treats a null lang as absent', () => {
    const result = parsePassLine('{"ok":true,"ocr":"","lang":null,"blocks":0,"dhash":"0","r":1,"g":2,"b":3}');
    expect(result).toMatchObject({ ok: true, lang: null, dhash: 0n });
  });
});

describe('colorName', () => {
  it('names a saturated hue', () => {
    expect(colorName(220, 190, 40)).toBe('yellow');
    expect(colorName(30, 60, 180)).toBe('blue');
  });

  it('names low saturation by lightness, not hue', () => {
    expect(colorName(250, 250, 250)).toBe('white');
    expect(colorName(10, 10, 12)).toBe('black');
    expect(colorName(128, 130, 127)).toBe('grey');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/content/pass.test.ts`
Expected: FAIL — cannot resolve `./pass.ts`

- [ ] **Step 3: Write the implementation**

```ts
// mcp/src/content/pass.ts
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';

export type PassResult =
  | { readonly ok: true; readonly ocr: string; readonly lang: string | null;
      readonly blocks: number; readonly dhash: bigint;
      readonly r: number; readonly g: number; readonly b: number }
  | { readonly ok: false; readonly error: string };

interface RawLine {
  ok?: boolean; ocr?: string; lang?: string | null; blocks?: number;
  dhash?: string; r?: number; g?: number; b?: number; error?: string;
}

/** dhash arrives as 16 hex chars because JSON numbers cannot hold 64 bits exactly. */
export function parsePassLine(line: string): PassResult {
  let raw: RawLine;
  try {
    raw = JSON.parse(line) as RawLine;
  } catch {
    return { ok: false, error: `unparseable helper output: ${line.slice(0, 80)}` };
  }
  if (raw.ok !== true) return { ok: false, error: raw.error ?? 'helper reported failure' };
  return {
    ok: true,
    ocr: raw.ocr ?? '',
    lang: raw.lang ?? null,
    blocks: raw.blocks ?? 0,
    dhash: BigInt(`0x${raw.dhash ?? '0'}`),
    r: raw.r ?? 0, g: raw.g ?? 0, b: raw.b ?? 0,
  };
}

const HUES: readonly (readonly [number, string])[] = [
  [15, 'red'], [45, 'orange'], [70, 'yellow'], [160, 'green'],
  [200, 'cyan'], [260, 'blue'], [320, 'magenta'], [360, 'red'],
];

/** Names a colour so a person can ask for "the yellow ones" without knowing RGB. */
export function colorName(r: number, g: number, b: number): string {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 25) {
    if (max > 200) return 'white';
    if (max < 60) return 'black';
    return 'grey';
  }
  let hue: number;
  if (max === r) hue = ((g - b) / delta) * 60;
  else if (max === g) hue = ((b - r) / delta + 2) * 60;
  else hue = ((r - g) / delta + 4) * 60;
  if (hue < 0) hue += 360;
  return HUES.find(([bound]) => hue <= bound)?.[1] ?? 'red';
}

/**
 * One long-lived helper process.
 *
 * Spawning per image would cost about an hour of pure process startup over this
 * library — the same trap phase 1 avoided by batching exiftool.
 */
export class ContentPass {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly lines: readline.Interface;
  private queue: ((result: PassResult) => void)[] = [];

  constructor(binary: string) {
    this.child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.lines = readline.createInterface({ input: this.child.stdout });
    this.lines.on('line', (line) => {
      this.queue.shift()?.(parsePassLine(line));
    });
    this.child.on('exit', () => {
      for (const resolve of this.queue) resolve({ ok: false, error: 'helper exited' });
      this.queue = [];
    });
  }

  run(path: string, thumb: string): Promise<PassResult> {
    return new Promise((resolve) => {
      this.queue.push(resolve);
      this.child.stdin.write(`${JSON.stringify({ path, thumb })}\n`);
    });
  }

  close(): void {
    this.child.stdin.end();
    this.lines.close();
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd mcp && npx vitest run src/content/pass.test.ts`
Expected: PASS, 6 tests

- [ ] **Step 5: Commit**

```bash
git add mcp/src/content/pass.ts mcp/src/content/pass.test.ts
git commit -m "feat(content): drive the swift helper as a long-lived process"
```

---

### Task 5: build-content command

The expensive pass. Resumable, because it runs for hours.

**Files:**
- Create: `mcp/src/content/build.ts`
- Test: `mcp/src/content/build.test.ts`
- Modify: `mcp/src/cli.ts`
- Modify: `mcp/package.json`

**Interfaces:**
- Consumes: `openContentStore`, `putOcr`, `putVisual`, `knownShas` (Task 1); `decodeSource` (Task 2); `ContentPass`, `colorName` (Task 4)
- Produces: `selectPending(all, known): PendingPhoto[]`, `runBuildContent(options: { force: boolean }): Promise<void>`
- `PendingPhoto = { sha256: string; path: string }`

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/content/build.test.ts
import { describe, expect, it } from 'vitest';
import { selectPending } from './build.ts';

describe('selectPending', () => {
  it('skips what the store already knows', () => {
    const all = [{ sha256: 'a', path: '/1.jpg' }, { sha256: 'b', path: '/2.jpg' }];
    expect(selectPending(all, new Set(['a']))).toEqual([{ sha256: 'b', path: '/2.jpg' }]);
  });

  it('keeps one photo per sha256 — duplicate files are one unit of work', () => {
    const all = [
      { sha256: 'a', path: '/1.jpg' },
      { sha256: 'a', path: '/copy/1.jpg' },
      { sha256: 'b', path: '/2.jpg' },
    ];
    expect(selectPending(all, new Set())).toEqual([
      { sha256: 'a', path: '/1.jpg' },
      { sha256: 'b', path: '/2.jpg' },
    ]);
  });

  it('drops photos with no usable sha256', () => {
    const all = [{ sha256: '', path: '/1.jpg' }, { sha256: 'b', path: '/2.jpg' }];
    expect(selectPending(all, new Set())).toEqual([{ sha256: 'b', path: '/2.jpg' }]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/content/build.test.ts`
Expected: FAIL — cannot resolve `./build.ts`

- [ ] **Step 3: Write the implementation**

```ts
// mcp/src/content/build.ts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { loadConfig, paths } from '../config.ts';
import { ContentPass, colorName, type PassResult } from './pass.ts';
import { decodeSource } from './source.ts';
import { knownShas, openContentStore, putOcr, putVisual } from './store.ts';

const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

export interface PendingPhoto {
  readonly sha256: string;
  readonly path: string;
}

/**
 * The work list.
 *
 * Deduplicating by `sha256` is not an optimisation: two copies of one file have
 * identical content, so computing both would write the same row twice and waste
 * a decode. The store is keyed by content for exactly this reason.
 */
export function selectPending(
  all: readonly PendingPhoto[],
  known: ReadonlySet<string>,
): PendingPhoto[] {
  const seen = new Set<string>(known);
  const out: PendingPhoto[] = [];
  for (const photo of all) {
    if (photo.sha256.length === 0 || seen.has(photo.sha256)) continue;
    seen.add(photo.sha256);
    out.push(photo);
  }
  return out;
}

export async function runBuildContent(options: { readonly force: boolean }): Promise<void> {
  const config = loadConfig();
  const binary = path.join(fileURLToPath(new URL('../../tools/bin/contentpass', import.meta.url)));
  if (!fs.existsSync(binary)) {
    throw new Error(`No helper at ${binary}. Run "tools/build.sh" first.`);
  }
  if (!fs.existsSync(config.indexPath)) {
    throw new Error(`No index at ${config.indexPath}. Run "npm run build-index" first.`);
  }

  const index = new Database(config.indexPath, { readonly: true, fileMustExist: true });
  const all = index
    .prepare('SELECT sha256, path FROM photos WHERE sha256 IS NOT NULL ORDER BY id')
    .all() as PendingPhoto[];
  index.close();

  const store = openContentStore(paths.contentDb(config));
  const known = options.force ? new Set<string>() : knownShas(store, 'visual');
  const pending = selectPending(all, known);
  log(`${all.length} photos, ${all.length - pending.length} already done, ${pending.length} to do`);
  if (pending.length === 0) {
    store.close();
    return;
  }

  const originalsRoot = path.join(config.targetRoot, 'originals');
  const rawDecoded = paths.rawDecoded(config);
  const scratch = paths.thumbScratch(config);
  fs.mkdirSync(scratch, { recursive: true });

  const helper = new ContentPass(binary);
  const startedAt = process.hrtime.bigint();
  let done = 0;
  let failed = 0;
  let skipped = 0;

  const write = store.transaction((batch: { photo: PendingPhoto; result: PassResult }[]) => {
    for (const { photo, result } of batch) {
      if (!result.ok) continue;
      putOcr(store, {
        sha256: photo.sha256, text: result.ocr, lang: result.lang, blocks: result.blocks,
      });
      putVisual(store, {
        sha256: photo.sha256, dhash: result.dhash,
        r: result.r, g: result.g, b: result.b,
        colorName: colorName(result.r, result.g, result.b),
      });
    }
  });

  try {
    let batch: { photo: PendingPhoto; result: PassResult }[] = [];
    for (const photo of pending) {
      const source = decodeSource(photo.path, originalsRoot, rawDecoded);
      if (source === null || !fs.existsSync(source)) {
        skipped += 1;
        continue;
      }
      const result = await helper.run(source, path.join(scratch, `${photo.sha256}.jpg`));
      if (result.ok) done += 1;
      else failed += 1;
      batch.push({ photo, result });

      if (batch.length >= 200) {
        write(batch);
        batch = [];
        const elapsed = Number(process.hrtime.bigint() - startedAt) / 1e9;
        const rate = (done + failed) / Math.max(elapsed, 0.001);
        const left = (pending.length - done - failed - skipped) / Math.max(rate, 0.001);
        log(`${done + failed}/${pending.length} — ${failed} failed, ${skipped} skipped — ` +
            `${rate.toFixed(1)}/s, ~${(left / 60).toFixed(0)} min left`);
      }
    }
    if (batch.length > 0) write(batch);
  } finally {
    helper.close();
    store.close();
  }

  log(`\nfinished: ${done} done, ${failed} failed, ${skipped} skipped`);
  log(`thumbnails in ${scratch} — stage B consumes them`);
}
```

- [ ] **Step 4: Wire the command**

Modify `mcp/src/cli.ts` to:

```ts
import { buildIndex } from './index/build.ts';
import { runBuildContent } from './content/build.ts';

const command = process.argv[2];
switch (command) {
  case 'build':
    await buildIndex();
    break;
  case 'build-content':
    await runBuildContent({ force: process.argv.includes('--force') });
    break;
  default:
    process.stderr.write('usage: tsx src/cli.ts build | build-content [--force]\n');
    process.exit(2);
}
```

Add to `mcp/package.json` scripts:

```json
"build-content": "tsx src/cli.ts build-content"
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd mcp && npx vitest run src/content/build.test.ts && npm run typecheck`
Expected: PASS, 3 tests, no type errors

The 224 px thumbnails are written even though stage A has no use for them.
They cost ~15 KB each against a decode that already happened, and writing them
now means stage B never has to decode the library a second time.

- [ ] **Step 6: Smoke-test on real photos**

```bash
cd mcp && npm run build-content 2>&1 | head -20
```

Let it process a few hundred, then interrupt with Ctrl-C. Re-run it and confirm the second run reports the first run's photos as "already done" — that is the resume property, and it is the whole reason the pass is safe to run for hours.

- [ ] **Step 7: Commit**

```bash
git add mcp/src/content/build.ts mcp/src/content/build.test.ts mcp/src/cli.ts mcp/package.json
git commit -m "feat(content): resumable OCR, hash and thumbnail pass"
```

---

### Task 6: Embedding sidecar — STAGE B, do not start yet

Python, offline, one run. The server never imports it.

**Files:**
- Create: `mcp/tools/embed.py`
- Create: `mcp/tools/requirements.txt`
- Create: `mcp/src/content/embed.ts`
- Test: `mcp/src/content/embed.test.ts`

**Interfaces:**
- Consumes: `putEmbedding`, `knownShas` from `./store.ts`
- Produces: `quantise(values: Float32Array): { scale: number; vec: Buffer }`, `parseEmbedLine(line: string): { sha256: string; vec: Float32Array } | null`, `runEmbed(options: { force: boolean }): Promise<void>`

**Before starting:** resolve open question 1 in `content_index_spec.md` — which multilingual model. Write ~30 French queries against a 2 000-photo sample and compare recall for `jina-clip-v2` and `siglip2-base-patch16-224`. The rest of this task is model-agnostic; only `MODEL` changes.

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/content/embed.test.ts
import { describe, expect, it } from 'vitest';
import { parseEmbedLine, quantise } from './embed.ts';

describe('quantise', () => {
  it('maps the largest magnitude to 127 and round-trips within the step size', () => {
    const source = new Float32Array([0.5, -0.25, 0, 0.125]);
    const { scale, vec } = quantise(source);

    expect(vec.length).toBe(4);
    expect(vec.readInt8(0)).toBe(127);
    expect(vec.readInt8(2)).toBe(0);
    for (let i = 0; i < source.length; i += 1) {
      expect(Math.abs(vec.readInt8(i) * scale - source[i]!)).toBeLessThan(scale);
    }
  });

  it('survives an all-zero vector without dividing by zero', () => {
    const { scale, vec } = quantise(new Float32Array([0, 0]));
    expect(Number.isFinite(scale)).toBe(true);
    expect([...vec]).toEqual([0, 0]);
  });
});

describe('parseEmbedLine', () => {
  it('reads a sha and its base64 float32 vector', () => {
    const floats = new Float32Array([1, -1]);
    const line = `abc\t${Buffer.from(floats.buffer).toString('base64')}`;
    const parsed = parseEmbedLine(line);
    expect(parsed?.sha256).toBe('abc');
    expect([...(parsed?.vec ?? [])]).toEqual([1, -1]);
  });

  it('returns null on a malformed line rather than throwing', () => {
    expect(parseEmbedLine('no tab here')).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/content/embed.test.ts`
Expected: FAIL — cannot resolve `./embed.ts`

- [ ] **Step 3: Write the Python sidecar**

```python
# mcp/tools/embed.py
"""Turns the thumbnails from build-content into embeddings.

Reads thumbnail paths on stdin, one per line, named "<sha256>.jpg".
Writes "<sha256>\t<base64 float32 vector>" on stdout, one per line.

Offline only. The MCP server never runs this — it reads the vectors the
orchestrator stored.
"""
import base64
import sys

import torch
from PIL import Image
from transformers import AutoModel, AutoProcessor

MODEL = "jinaai/jina-clip-v2"
BATCH = 32

device = "mps" if torch.backends.mps.is_available() else "cpu"
model = AutoModel.from_pretrained(MODEL, trust_remote_code=True).to(device).eval()
processor = AutoProcessor.from_pretrained(MODEL, trust_remote_code=True)


def flush(paths):
    images = [Image.open(p).convert("RGB") for p in paths]
    inputs = processor(images=images, return_tensors="pt").to(device)
    with torch.no_grad():
        vectors = model.get_image_features(**inputs)
    vectors = torch.nn.functional.normalize(vectors, dim=-1).cpu().numpy()
    for path, vector in zip(paths, vectors):
        sha = path.rsplit("/", 1)[-1].rsplit(".", 1)[0]
        encoded = base64.b64encode(vector.astype("float32").tobytes()).decode()
        print(f"{sha}\t{encoded}", flush=True)


batch = []
for line in sys.stdin:
    path = line.strip()
    if not path:
        continue
    batch.append(path)
    if len(batch) >= BATCH:
        flush(batch)
        batch = []
if batch:
    flush(batch)
```

```
# mcp/tools/requirements.txt
torch>=2.4
transformers>=4.44
pillow>=10.0
einops>=0.8
timm>=1.0
```

- [ ] **Step 4: Write the TypeScript orchestrator**

```ts
// mcp/src/content/embed.ts
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { loadConfig, paths } from '../config.ts';
import { knownShas, openContentStore, putEmbedding } from './store.ts';

const MODEL = 'jina-clip-v2';

const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

/**
 * int8 with a per-vector scale.
 *
 * 42 913 x 1024 dims is 44 MB quantised against 176 MB in float32, and the
 * server holds the whole set in memory to score exactly. Recall loss at this
 * corpus size is not measurable; the memory saving is.
 */
export function quantise(values: Float32Array): { scale: number; vec: Buffer } {
  let peak = 0;
  for (const value of values) peak = Math.max(peak, Math.abs(value));
  const scale = peak === 0 ? 1 : peak / 127;
  const vec = Buffer.alloc(values.length);
  for (let i = 0; i < values.length; i += 1) {
    vec.writeInt8(Math.max(-127, Math.min(127, Math.round(values[i]! / scale))), i);
  }
  return { scale, vec };
}

export function parseEmbedLine(line: string): { sha256: string; vec: Float32Array } | null {
  const tab = line.indexOf('\t');
  if (tab <= 0) return null;
  const buffer = Buffer.from(line.slice(tab + 1), 'base64');
  if (buffer.length === 0 || buffer.length % 4 !== 0) return null;
  return {
    sha256: line.slice(0, tab),
    vec: new Float32Array(buffer.buffer, buffer.byteOffset, buffer.length / 4),
  };
}

export async function runEmbed(options: { readonly force: boolean }): Promise<void> {
  const config = loadConfig();
  const scratch = paths.thumbScratch(config);
  if (!fs.existsSync(scratch)) throw new Error(`No thumbnails at ${scratch}. Run build-content first.`);

  const store = openContentStore(paths.contentDb(config));
  const known = options.force ? new Set<string>() : knownShas(store, 'embeddings');
  const todo = fs
    .readdirSync(scratch)
    .filter((name) => name.endsWith('.jpg') && !known.has(name.slice(0, -4)));
  log(`${todo.length} thumbnails to embed with ${MODEL}`);
  if (todo.length === 0) {
    store.close();
    return;
  }

  const script = fileURLToPath(new URL('../../tools/embed.py', import.meta.url));
  const child = spawn('python3', [script], { stdio: ['pipe', 'pipe', 'inherit'] });
  let written = 0;

  const insert = store.transaction((rows: { sha256: string; vec: Float32Array }[]) => {
    for (const row of rows) {
      const { scale, vec } = quantise(row.vec);
      putEmbedding(store, { sha256: row.sha256, model: MODEL, dim: row.vec.length, scale, vec });
    }
  });

  let pending: { sha256: string; vec: Float32Array }[] = [];
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    const parsed = parseEmbedLine(line);
    if (parsed === null) return;
    pending.push(parsed);
    if (pending.length >= 256) {
      insert(pending);
      written += pending.length;
      pending = [];
      log(`${written}/${todo.length}`);
    }
  });

  for (const name of todo) child.stdin.write(`${path.join(scratch, name)}\n`);
  child.stdin.end();

  await new Promise<void>((resolve) => child.on('exit', () => resolve()));
  if (pending.length > 0) {
    insert(pending);
    written += pending.length;
  }
  store.close();
  log(`\nembedded ${written} photos`);
}
```

- [ ] **Step 5: Wire the command**

Add the case to `mcp/src/cli.ts`:

```ts
  case 'embed':
    await runEmbed({ force: process.argv.includes('--force') });
    break;
```

Add to `mcp/package.json` scripts:

```json
"embed": "tsx src/cli.ts embed"
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd mcp && npx vitest run src/content/embed.test.ts && npm run typecheck`
Expected: PASS, 4 tests, no type errors

- [ ] **Step 7: Commit**

```bash
git add mcp/tools/embed.py mcp/tools/requirements.txt mcp/src/content/embed.ts mcp/src/content/embed.test.ts mcp/src/cli.ts mcp/package.json
git commit -m "feat(content): embed thumbnails through an offline python sidecar"
```

---

### Task 7: Join the content store into the index

`build-index` starts filling `photos_fts.caption`, which the schema has always declared and never used.

**Files:**
- Modify: `mcp/src/index/build.ts`
- Test: `mcp/src/index/content.test.ts`
- Create: `mcp/src/index/content.ts`

**Interfaces:**
- Produces: `attachContent(db: Database.Database, contentPath: string): boolean`, `ftsCaption(ocrText: string, colorName: string | null): string`

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/index/content.test.ts
import { describe, expect, it } from 'vitest';
import { ftsCaption } from './content.ts';

describe('ftsCaption', () => {
  it('joins OCR text and colour into one searchable field', () => {
    expect(ftsCaption('250 g de farine', 'yellow')).toBe('250 g de farine yellow');
  });

  it('collapses newlines, which FTS would otherwise keep as-is', () => {
    expect(ftsCaption('ligne un\nligne deux', null)).toBe('ligne un ligne deux');
  });

  it('returns an empty string when there is nothing to say', () => {
    expect(ftsCaption('', null)).toBe('');
  });

  it('caps runaway OCR so one screenshot of a wall of text cannot dominate the index', () => {
    expect(ftsCaption('mot '.repeat(5000), null).length).toBeLessThanOrEqual(4000);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/index/content.test.ts`
Expected: FAIL — cannot resolve `./content.ts`

- [ ] **Step 3: Write the implementation**

```ts
// mcp/src/index/content.ts
import fs from 'node:fs';
import type Database from 'better-sqlite3';

/** One screenshot of a manual should not outweigh a thousand photos in FTS ranking. */
const MAX_CAPTION = 4000;

export function ftsCaption(ocrText: string, colorName: string | null): string {
  const flat = ocrText.replace(/\s+/gu, ' ').trim();
  const parts = [flat, colorName ?? ''].filter((p) => p.length > 0);
  return parts.join(' ').slice(0, MAX_CAPTION);
}

/**
 * Attaches the content store read-only, or reports that there is none.
 *
 * The index must build without it: content is expensive and optional, and a
 * fresh clone of this repo has to produce a working server before anyone has
 * run a three-hour pass.
 */
export function attachContent(db: Database.Database, contentPath: string): boolean {
  if (!fs.existsSync(contentPath)) return false;
  db.prepare('ATTACH DATABASE ? AS content').run(contentPath);
  return true;
}
```

- [ ] **Step 4: Use it in the index build**

In `mcp/src/index/build.ts`, after the `photos` rows are inserted and before the FTS rows are written, attach the store and read the OCR text. Locate the block that populates `photos_fts` and give each row its caption:

```ts
import { attachContent, ftsCaption } from './content.ts';

// … after photos are inserted:
const hasContent = attachContent(db, paths.contentDb(config));
log(hasContent ? 'content store attached' : 'no content store, captions left empty');

const contentBySha = new Map<string, { text: string; colorName: string }>();
if (hasContent) {
  const rows = db
    .prepare(
      `SELECT o.sha256 AS sha256, o.text AS text, coalesce(v.colorName, '') AS colorName
         FROM content.ocr o LEFT JOIN content.visual v ON v.sha256 = o.sha256`,
    )
    .all() as { sha256: string; text: string; colorName: string }[];
  for (const row of rows) contentBySha.set(row.sha256, { text: row.text, colorName: row.colorName });
  log(`captions available for ${contentBySha.size} photos`);
}
```

Then, where each FTS row is built, replace the empty caption with:

```ts
const content = photo.sha256 === null ? undefined : contentBySha.get(photo.sha256);
const caption = content === undefined ? '' : ftsCaption(content.text, content.colorName);
```

- [ ] **Step 5: Run the tests and rebuild the index**

Run: `cd mcp && npx vitest run src/index/content.test.ts && npm test && npm run build-index`
Expected: all tests pass; the build logs `content store attached` and a caption count matching the rows in `mcp-content.db`.

- [ ] **Step 6: Verify OCR is searchable end to end**

```bash
cd mcp && npx tsx -e "
import Database from 'better-sqlite3';
const db = new Database(process.env.LR_INDEX ?? '/Volumes/OWC Envoy Ultra/Pictures/lightroom/work/mcp-index.db', { readonly: true });
console.log(db.prepare(\"SELECT count(*) c FROM photos_fts WHERE photos_fts MATCH 'caption:farine'\").get());
"
```

Expected: a non-zero count — `Gigi Recettes` holds 726 photographed recipes.

- [ ] **Step 7: Commit**

```bash
git add mcp/src/index/content.ts mcp/src/index/content.test.ts mcp/src/index/build.ts
git commit -m "feat(index): fold OCR text and colour into the FTS caption column"
```

---

### Task 8: Vector search — STAGE B, do not start yet

Exact brute force. At 43 k vectors an ANN index would add a dependency and an approximation for no measurable gain — and brute force is what makes filters compose exactly.

**Files:**
- Create: `mcp/src/content/knn.ts`
- Test: `mcp/src/content/knn.test.ts`

**Interfaces:**
- Produces:
  - `loadVectors(db: Database.Database): VectorSet | null`
  - `VectorSet = { dim: number; model: string; shas: string[]; data: Int8Array; scales: Float32Array }`
  - `topK(set: VectorSet, query: Float32Array, allowed: Set<string> | null, k: number): { sha256: string; score: number }[]`

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/content/knn.test.ts
import { describe, expect, it } from 'vitest';
import { topK, type VectorSet } from './knn.ts';

function set(vectors: Record<string, number[]>): VectorSet {
  const shas = Object.keys(vectors);
  const dim = vectors[shas[0]!]!.length;
  const data = new Int8Array(shas.length * dim);
  const scales = new Float32Array(shas.length);
  shas.forEach((sha, i) => {
    data.set(vectors[sha]!.map((v) => Math.round(v * 127)), i * dim);
    scales[i] = 1 / 127;
  });
  return { dim, model: 'test', shas, data, scales };
}

describe('topK', () => {
  const vectors = set({ a: [1, 0], b: [0, 1], c: [-1, 0] });

  it('ranks by cosine similarity, closest first', () => {
    const result = topK(vectors, new Float32Array([1, 0]), null, 3);
    expect(result.map((r) => r.sha256)).toEqual(['a', 'b', 'c']);
    expect(result[0]!.score).toBeGreaterThan(0.9);
    expect(result[2]!.score).toBeLessThan(-0.9);
  });

  it('scores only the allowed set — this is how SQL filters compose with search', () => {
    const result = topK(vectors, new Float32Array([1, 0]), new Set(['b', 'c']), 3);
    expect(result.map((r) => r.sha256)).toEqual(['b', 'c']);
  });

  it('returns everything when k exceeds the corpus', () => {
    expect(topK(vectors, new Float32Array([1, 0]), null, 99)).toHaveLength(3);
  });

  it('returns nothing when the allowed set is empty', () => {
    expect(topK(vectors, new Float32Array([1, 0]), new Set(), 3)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/content/knn.test.ts`
Expected: FAIL — cannot resolve `./knn.ts`

- [ ] **Step 3: Write the implementation**

```ts
// mcp/src/content/knn.ts
import type Database from 'better-sqlite3';

export interface VectorSet {
  readonly dim: number;
  readonly model: string;
  readonly shas: string[];
  /** All vectors, contiguous: row i occupies [i * dim, (i + 1) * dim). */
  readonly data: Int8Array;
  readonly scales: Float32Array;
}

/**
 * Loads every vector into one contiguous buffer.
 *
 * 43 k x 1024 int8 is 44 MB — small enough to hold, and holding it turns
 * similarity into a linear scan measured in milliseconds. That in turn removes
 * the hard problem an ANN index creates: filters can be applied first, exactly,
 * because there is no index whose recall depends on them.
 */
export function loadVectors(db: Database.Database): VectorSet | null {
  const rows = db
    .prepare('SELECT sha256, model, dim, scale, vec FROM content.embeddings ORDER BY sha256')
    .all() as { sha256: string; model: string; dim: number; scale: number; vec: Buffer }[];
  if (rows.length === 0) return null;

  const dim = rows[0]!.dim;
  const usable = rows.filter((r) => r.dim === dim && r.vec.length === dim);
  const data = new Int8Array(usable.length * dim);
  const scales = new Float32Array(usable.length);
  const shas: string[] = [];

  usable.forEach((row, i) => {
    data.set(new Int8Array(row.vec.buffer, row.vec.byteOffset, dim), i * dim);
    scales[i] = row.scale;
    shas.push(row.sha256);
  });

  return { dim, model: rows[0]!.model, shas, data, scales };
}

export function topK(
  set: VectorSet,
  query: Float32Array,
  allowed: Set<string> | null,
  k: number,
): { sha256: string; score: number }[] {
  let queryNorm = 0;
  for (const value of query) queryNorm += value * value;
  queryNorm = Math.sqrt(queryNorm) || 1;

  const scored: { sha256: string; score: number }[] = [];
  for (let i = 0; i < set.shas.length; i += 1) {
    const sha = set.shas[i]!;
    if (allowed !== null && !allowed.has(sha)) continue;

    const base = i * set.dim;
    let dot = 0;
    let norm = 0;
    for (let d = 0; d < set.dim; d += 1) {
      const value = set.data[base + d]!;
      dot += value * query[d]!;
      norm += value * value;
    }
    const denominator = Math.sqrt(norm) * queryNorm || 1;
    scored.push({ sha256: sha, score: dot / denominator });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd mcp && npx vitest run src/content/knn.test.ts`
Expected: PASS, 4 tests

- [ ] **Step 5: Commit**

```bash
git add mcp/src/content/knn.ts mcp/src/content/knn.test.ts
git commit -m "feat(content): exact brute-force vector search over the whole corpus"
```

---

### Task 9: Semantic search in `search_photos` — STAGE B, do not start yet

Three parameters on the existing tool, not a rival tool: a separate semantic search would stop filters composing and force the model to choose between them.

**Files:**
- Modify: `mcp/src/tools/queries.ts:3-30` (the `SearchArgs` interface and `SORTS`)
- Modify: `mcp/src/tools/queries.ts:158` (`searchPhotos`)
- Modify: `mcp/src/index.ts:20-56` (`searchShape` and the tool registration)
- Create: `mcp/src/content/query.ts`
- Test: `mcp/src/content/query.test.ts`

**Interfaces:**
- Consumes: `VectorSet`, `topK`, `loadVectors` (Task 8)
- Produces: `embedText(text: string): Promise<Float32Array>`, `rankBySimilarity(rows, scores): PhotoSummary[]`
- `SearchArgs` gains `describe?: string`, `similarTo?: number`, and `sort` gains `'relevance'`

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/content/query.test.ts
import { describe, expect, it } from 'vitest';
import { rankBySimilarity } from './query.ts';

describe('rankBySimilarity', () => {
  const rows = [
    { id: 1, sha256: 'a', path: '/1.jpg' },
    { id: 2, sha256: 'b', path: '/2.jpg' },
    { id: 3, sha256: 'c', path: '/3.jpg' },
  ];

  it('orders rows by their score and attaches it', () => {
    const ranked = rankBySimilarity(rows, [
      { sha256: 'c', score: 0.9 }, { sha256: 'a', score: 0.5 },
    ]);
    expect(ranked.map((r) => r.id)).toEqual([3, 1]);
    expect(ranked[0]).toMatchObject({ id: 3, score: 0.9 });
  });

  it('drops rows the vector set has no embedding for', () => {
    const ranked = rankBySimilarity(rows, [{ sha256: 'b', score: 0.7 }]);
    expect(ranked.map((r) => r.id)).toEqual([2]);
  });

  it('returns nothing when nothing scored', () => {
    expect(rankBySimilarity(rows, [])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/content/query.test.ts`
Expected: FAIL — cannot resolve `./query.ts`

- [ ] **Step 3: Write the query module**

```ts
// mcp/src/content/query.ts
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface Scorable {
  readonly id: number;
  readonly sha256: string | null;
}

/**
 * Text queries are embedded on demand.
 *
 * One query per search is a few hundred milliseconds through the sidecar, and
 * queries are typed by a person, so the cost is invisible. Keeping the encoder
 * out of the server is what lets the server stay pure TypeScript.
 */
export async function embedText(text: string): Promise<Float32Array> {
  const script = fileURLToPath(new URL('../../tools/embed_text.py', import.meta.url));
  const { stdout } = await run('python3', [script, text], { maxBuffer: 1 << 20 });
  const buffer = Buffer.from(stdout.trim(), 'base64');
  return new Float32Array(buffer.buffer, buffer.byteOffset, buffer.length / 4);
}

export function rankBySimilarity<T extends Scorable>(
  rows: readonly T[],
  scores: readonly { sha256: string; score: number }[],
): (T & { score: number })[] {
  const byId = new Map<string, T>();
  for (const row of rows) if (row.sha256 !== null) byId.set(row.sha256, row);
  return scores.flatMap((s) => {
    const row = byId.get(s.sha256);
    return row === undefined ? [] : [{ ...row, score: s.score }];
  });
}
```

- [ ] **Step 4: Write the text encoder**

```python
# mcp/tools/embed_text.py
"""Embeds one query string with the same model build-content used for images.

Prints the base64 float32 vector. Called once per semantic search.
"""
import base64
import sys

import torch
from transformers import AutoModel, AutoTokenizer

MODEL = "jinaai/jina-clip-v2"

model = AutoModel.from_pretrained(MODEL, trust_remote_code=True).eval()
tokenizer = AutoTokenizer.from_pretrained(MODEL, trust_remote_code=True)

inputs = tokenizer([sys.argv[1]], return_tensors="pt", padding=True, truncation=True)
with torch.no_grad():
    vector = model.get_text_features(**inputs)
vector = torch.nn.functional.normalize(vector, dim=-1)[0].numpy().astype("float32")
print(base64.b64encode(vector.tobytes()).decode())
```

- [ ] **Step 5: Extend `SearchArgs` and the sort table**

In `mcp/src/tools/queries.ts`, add to `SearchArgs`:

```ts
  describe?: string;
  similarTo?: number;
  sort?: 'date' | 'rating' | 'aesthetics' | 'path' | 'relevance';
```

`SORTS` gains no entry: relevance is applied in TypeScript after scoring, because SQLite cannot order by a value it never computed. Guard the lookup so `'relevance'` falls back to `path` for the SQL pass:

```ts
const orderBy = args.sort === 'relevance' ? SORTS['path']! : SORTS[args.sort ?? 'date']!;
```

- [ ] **Step 6: Branch `searchPhotos` on the semantic path**

In `searchPhotos`, when `describe` or `similarTo` is set: run the existing filter SQL with `limit` raised to the whole filtered set (no `LIMIT`), collect the `sha256` values into a `Set`, call `topK`, then `rankBySimilarity`, then apply `offset`/`limit` in TypeScript. Keep the non-semantic path exactly as it is — it is the hot path and must not slow down.

- [ ] **Step 7: Register the new parameters**

In `mcp/src/index.ts`, add to `searchShape`:

```ts
  describe: z.string().optional()
    .describe('Describe what is in the picture, in any language — "a red boat at sunset"'),
  similarTo: z.number().int().optional()
    .describe('Photo id: return photos that look like this one'),
  sort: z.enum(['date', 'rating', 'aesthetics', 'path', 'relevance']).optional(),
```

Update the `search_photos` description to mention that `text` also matches text visible inside the image.

- [ ] **Step 8: Run the tests**

Run: `cd mcp && npm test && npm run typecheck`
Expected: all pass, no type errors

- [ ] **Step 9: Verify end to end**

Restart the MCP server, then run a semantic query and confirm it returns plausible photos for something no keyword covers, for example "bateau rouge au coucher du soleil". Then confirm `describe` combined with `year: 2019` returns only 2019 photos — that is the filter-composes-with-search property.

- [ ] **Step 10: Commit**

```bash
git add mcp/src/content/query.ts mcp/src/content/query.test.ts mcp/tools/embed_text.py mcp/src/tools/queries.ts mcp/src/index.ts
git commit -m "feat(mcp): semantic and similarity search on search_photos"
```

---

### Task 10: find_duplicates

**Files:**
- Create: `mcp/src/content/duplicates.ts`
- Test: `mcp/src/content/duplicates.test.ts`
- Modify: `mcp/src/index.ts`

**Interfaces:**
- Produces: `hamming(a: bigint, b: bigint): number`, `findDuplicates(db, maxDistance: number, limit: number): DuplicateGroup[]`
- `DuplicateGroup = { distance: number; photos: { id: number; path: string }[] }`

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/content/duplicates.test.ts
import { describe, expect, it } from 'vitest';
import { hamming } from './duplicates.ts';

describe('hamming', () => {
  it('is zero for identical hashes', () => {
    expect(hamming(0xff00ff00ff00ff00n, 0xff00ff00ff00ff00n)).toBe(0);
  });

  it('counts differing bits', () => {
    expect(hamming(0b1011n, 0b1000n)).toBe(2);
  });

  it('counts a full 64-bit inversion', () => {
    expect(hamming(0n, 0xffffffffffffffffn)).toBe(64);
  });

  it('handles the sign bit, which SQLite stores as a negative integer', () => {
    expect(hamming(-1n & 0xffffffffffffffffn, 0xffffffffffffffffn)).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/content/duplicates.test.ts`
Expected: FAIL — cannot resolve `./duplicates.ts`

- [ ] **Step 3: Write the implementation**

```ts
// mcp/src/content/duplicates.ts
import type Database from 'better-sqlite3';

const MASK = 0xffffffffffffffffn;

export function hamming(a: bigint, b: bigint): number {
  let diff = (a ^ b) & MASK;
  let count = 0;
  while (diff !== 0n) {
    diff &= diff - 1n;
    count += 1;
  }
  return count;
}

export interface DuplicateGroup {
  readonly distance: number;
  readonly photos: { readonly id: number; readonly path: string }[];
}

/**
 * Pairs of photos whose framing matches.
 *
 * 43 k hashes is 920 million comparisons — about a second, and this tool is
 * called by hand, not in a loop. Bucketing by the top 16 bits would cut that,
 * at the cost of missing pairs that straddle a bucket; correctness wins here.
 */
export function findDuplicates(
  db: Database.Database,
  maxDistance: number,
  limit: number,
): DuplicateGroup[] {
  const rows = db
    .prepare(
      `SELECT p.id AS id, p.path AS path, v.dhash AS dhash
         FROM photos p JOIN content.visual v ON v.sha256 = p.sha256`,
    )
    .safeIntegers()
    .all() as { id: bigint; path: string; dhash: bigint }[];

  const groups: DuplicateGroup[] = [];
  for (let i = 0; i < rows.length && groups.length < limit; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      const distance = hamming(rows[i]!.dhash, rows[j]!.dhash);
      if (distance > maxDistance) continue;
      groups.push({
        distance,
        photos: [
          { id: Number(rows[i]!.id), path: rows[i]!.path },
          { id: Number(rows[j]!.id), path: rows[j]!.path },
        ],
      });
      if (groups.length >= limit) break;
    }
  }
  return groups.sort((a, b) => a.distance - b.distance);
}
```

- [ ] **Step 4: Register the tool**

In `mcp/src/index.ts`:

```ts
server.tool(
  'find_duplicates',
  'Finds photos that look the same. Distance 0 is identical framing; 5 still catches a burst.',
  {
    maxDistance: z.number().int().min(0).max(20).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  },
  async (args) => json(findDuplicates(db, args.maxDistance ?? 0, args.limit ?? 50)),
);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd mcp && npx vitest run src/content/duplicates.test.ts && npm run typecheck`
Expected: PASS, 4 tests, no type errors

- [ ] **Step 6: Commit**

```bash
git add mcp/src/content/duplicates.ts mcp/src/content/duplicates.test.ts mcp/src/index.ts
git commit -m "feat(mcp): find_duplicates over perceptual hashes"
```

---

### Task 11: Serve raw photos

`get_image` refuses 766 photos on a premise that is false: `sips` decodes CR2, ORF and DNG natively, and they are already pre-decoded to PNG.

**Files:**
- Modify: `mcp/src/tools/image.ts:10` (the `UNSUPPORTED` set) and `mcp/src/tools/image.ts:27-40`
- Test: `mcp/src/tools/image.test.ts`

**Interfaces:**
- Consumes: `decodeSource` (Task 2)
- Produces: `renderImage(photoPath, maxEdge, cacheDir, rawDecodedRoot, originalsRoot)` — two new trailing parameters

- [ ] **Step 1: Write the failing test**

```ts
// mcp/src/tools/image.test.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderImage } from './image.ts';

describe('renderImage', () => {
  it('renders a raw photo from its pre-decoded png instead of refusing', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));
    const originals = path.join(root, 'originals');
    const decoded = path.join(root, 'raw-decoded');
    fs.mkdirSync(path.join(originals, 'a'), { recursive: true });
    fs.mkdirSync(path.join(decoded, 'a'), { recursive: true });

    // A real 2x2 png, so sips has something it can actually resize.
    fs.writeFileSync(path.join(originals, 'a', 'x.CR2'), 'not a real raw');
    fs.writeFileSync(
      path.join(decoded, 'a', 'x.png'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP8z4APMOGVHVbSAM0eAROJ1p0mAAAAAElFTkSuQmCC',
        'base64',
      ),
    );

    const result = await renderImage(
      path.join(originals, 'a', 'x.CR2'), 64, path.join(root, 'cache'), decoded, originals,
    );
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.base64.length).toBeGreaterThan(0);
  });

  it('still refuses a video, which has no still to render', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));
    const originals = path.join(root, 'originals');
    fs.mkdirSync(originals, { recursive: true });
    fs.writeFileSync(path.join(originals, 'c.m4v'), 'x');

    await expect(
      renderImage(path.join(originals, 'c.m4v'), 64, path.join(root, 'cache'), root, originals),
    ).rejects.toThrow(/video|cannot/iu);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd mcp && npx vitest run src/tools/image.test.ts`
Expected: FAIL — `renderImage` takes three arguments, and CR2 is rejected

- [ ] **Step 3: Rewrite the guard**

Replace the `UNSUPPORTED` set and the format check in `mcp/src/tools/image.ts`:

```ts
import { decodeSource } from '../content/source.ts';

/**
 * Renders a downscaled photo.
 *
 * Raw is not the problem it was assumed to be: `sips` decodes CR2, ORF and DNG
 * through ImageIO, and every raw original in this library is already decoded to
 * lossless PNG under `work/raw-decoded/`. Only video has no still to render.
 */
export async function renderImage(
  photoPath: string,
  maxEdge: number,
  cacheDir: string,
  rawDecodedRoot: string,
  originalsRoot: string,
): Promise<ImageResult> {
  const source = decodeSource(photoPath, originalsRoot, rawDecodedRoot);
  if (source === null) {
    throw new Error(`Cannot render ${path.extname(photoPath)} — no still image. The path is still usable.`);
  }
  if (!fs.existsSync(source)) throw new Error(`File not found: ${source}`);
  // … the rest is unchanged, reading `source` instead of `photoPath`.
}
```

- [ ] **Step 4: Update the caller**

In `mcp/src/index.ts`, pass the two new arguments from `paths`:

```ts
  async (args) => {
    const photo = getPhoto(db, args.id);
    if (photo === null) throw new Error(`No photo with id ${args.id}`);
    const image = await renderImage(
      photo['path'] as string, args.maxEdge ?? 1024, paths.renderCache(config),
      paths.rawDecoded(config), path.join(config.targetRoot, 'originals'),
    );
    return { content: [{ type: 'image' as const, data: image.base64, mimeType: image.mimeType }] };
  },
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd mcp && npx vitest run src/tools/image.test.ts && npm test && npm run typecheck`
Expected: PASS, no type errors

- [ ] **Step 6: Verify against a real CR2**

Restart the server and call `get_image` on a photo whose path ends in `.CR2`. It must return an image rather than the old refusal.

- [ ] **Step 7: Commit**

```bash
git add mcp/src/tools/image.ts mcp/src/tools/image.test.ts mcp/src/index.ts
git commit -m "fix(mcp): render raw photos instead of refusing them"
```

---

### Task 12: Documentation

**Files:**
- Modify: `CLAUDE.md`
- Modify: `user.html`

- [ ] **Step 1: Update the project context**

In `CLAUDE.md`, under **Status**, record: the content index exists, how many photos carry OCR text and embeddings, which model, the size of `mcp-content.db`, and the date of the run. Numbers here carry a measurement date; stale numbers are worse than no numbers.

Add to the **Verified environment** table that `sips` decodes CR2/ORF/DNG, and that `work/raw-decoded/` holds the pre-decoded PNGs with its measured size.

- [ ] **Step 2: Update the user manual**

In `user.html`, add `npm run build-content` and `npm run embed` to the MCP section, with the same shape as the existing entries: what it does, what it produces, whether it is safe to re-run. Both are resumable; say so. Mention that `tools/build.sh` must be run once first.

- [ ] **Step 3: Republish the manual**

Publish `user.html` to the same artifact URL so the link the user already has stays current.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md user.html
git commit -m "docs: record the content index and its commands"
```

---

## Self-review

**Spec coverage:** OCR → Tasks 3–5. Embeddings → Task 6. dHash → Tasks 3–5, consumed in Task 10. Dominant colour → Tasks 3–5, consumed in Task 7. Persistent store keyed by `sha256` → Task 1. `sha256` anti-join resume → Task 5. Attach and join → Task 7. `describe` / `similarTo` / `sort: 'relevance'` → Task 9. `text` matching OCR → Task 7. `find_duplicates` → Task 10. Raw decode and the wrong `UNSUPPORTED` list → Tasks 2 and 11. Commands → Tasks 5, 6. Captions (VLM) are explicitly out of scope and have no task, as specified.

**Type consistency:** `sha256` is the key in every module. `dhash` is `bigint` from Swift's hex string through `parsePassLine`, `putVisual`, `hamming`; SQLite reads it back with `.safeIntegers()`. `VectorSet` is produced by `loadVectors` and consumed by `topK` unchanged. `decodeSource(photoPath, originalsRoot, rawDecodedRoot)` keeps that argument order in both Task 5 and Task 11.

**Open questions carried from the spec:** the embedding model (blocks Task 6 only), Python versus `transformers.js` (same decision), and the 40 `.m4v` files (Task 2 currently skips them, which is the safe default).
