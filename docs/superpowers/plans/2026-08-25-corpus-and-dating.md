# Corpus and Dating Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transcribe the family's written record, parse the ship's logbook into structured fixes, and use them to propose a date and position for the 1 000 photographs of 1998-2002 that have neither.

**Architecture:** The repository becomes a monorepo. A new `packages/documents` ingests five sources into a rebuildable SQLite store, transcribing handwriting through a vision model and parsing the logbook's ruled table into `log_entries`. A new `packages/dating` brackets undated photos between fixes and writes *proposals*, never facts. Hand-authored corrections live as JSONL in git and are re-applied over the derived stores on every rebuild.

**Tech Stack:** TypeScript strict, Node 24, better-sqlite3, Vitest, Swift + PDFKit for page extraction, Anthropic API for transcription.

**Spec:** `docs/superpowers/specs/2026-08-25-corpus-and-dating-design.md`

## Global Constraints

- **TypeScript strict, no `any`** outside external untyped data. Explicit return types on exported functions.
- **Tests colocated**: `foo.ts` → `foo.test.ts`. Vitest. Run `npm test` from the package directory.
- **Conventional commits.** Code, comments, commit messages in English. Conversation is French.
- **Never write** to `originals/`, to any Lightroom catalog, to `work/mcp-content.db`, or to `work/raw-decoded/`.
- **Never write into `work/mcp-index.db`.** Dating proposals live in their own store and are read at index-build time through a read-only handle, exactly as the content store is.
- `data/annotations/` is the only irreplaceable directory. Nothing may rewrite a line there; the file is append-only.
- **Positions are degrees-and-minutes**, never decimal degrees. `14.43.9N` is 14°43.9′N. Reject minutes ≥ 60.
- **Read the logbook table's header row on every page.** Column order changes between pages: page 7 is `Date | Cap | Vent | Loc | Baro | …`, page 24 is `Date | Vent | Cap | Baro | Loc | …`.
- **Plausibility ceiling is 15 knots.** A fix requiring more is flagged for a human, never auto-corrected.
- **Discard the PDF text layer.** Both scans carry scanner OCR that is noise on cursive (`Hercredi Aott 39`). Use the page images only.
- Corpus size: **155 pages** — 52 logbook, 103 *Ma vie*, measured. No batching, no rate-limit machinery, no resume-by-chunk. Resume is per page.
- Page images render through an explicit `CGContext`, never `NSImage.lockFocus()` (screen backing scale doubles the output).
- **Requires `ANTHROPIC_API_KEY`** in the environment for Task 7 onward. Tasks 1-6 need no network.

---

## File Structure

```
packages/
  photo-index/                  moved from mcp/ — unchanged behaviour, 80 tests
  documents/
    tools/pdfpages.swift        EXISTS — page extraction, already built
    tools/build.sh              EXISTS
    src/config.ts               paths for the documents package
    src/schema.ts               documents, pages, passages, passages_fts
    src/store.ts                open/insert/read for the above
    src/pdf.ts                  runs pdfpages, reads pages.json into `pages`
    src/html.ts                 cp1252 HTML + Word narratives -> documents/passages
    src/vision.ts               one page image -> model, returns raw JSON
    src/prose.ts                prose transcription: prompt, parse, illegible spans
    src/table.ts                ruled table: header-driven column mapping
    src/position.ts             D.MM.t parsing, both directions
    src/logbook.ts              log_entries store, page span derivation
    src/plausibility.ts         15-knot check over consecutive fixes
    src/cli.ts                  ingest-web | extract-pages | transcribe | parse-log
  dating/
    src/config.ts
    src/schema.ts               proposals store
    src/bracket.ts              album -> window of log entries
    src/interpolate.ts          position between two fixes
    src/propose.ts              orchestration, writes proposals with evidence
    src/annotations.ts          JSONL read + apply over derived stores
    src/cli.ts                  propose-dates | apply-annotations
extractor/                      moved from phase_1/extractor/
data/annotations/               hand-authored JSONL, tracked in git
docs/pages/<doc>/pNNN.jpg       EXISTS — gitignored, rebuilt by pdfpages
```

---

### Task 1: Monorepo reorganisation

Pure move. No behaviour changes. The point is that any later regression is
attributable to new work rather than to the rename.

**Files:**
- Move: `mcp/` → `packages/photo-index/`
- Move: `phase_1/extractor/` → `extractor/`
- Move: `phase_1/specif.md` → `docs/phase-1-spec.md`
- Modify: `.mcp.json`
- Modify: `CLAUDE.md:18-24` (repository layout section)

**Interfaces:**
- Consumes: nothing.
- Produces: `packages/photo-index/` with all 80 tests green and the MCP server startable; `extractor/` with its 99 tests green.

- [ ] **Step 1: Record the baseline before touching anything**

```bash
cd mcp && npm test 2>&1 | tail -3
cd ../phase_1/extractor && npm test 2>&1 | tail -3
```

Expected: `80 passed` and `99 passed`. Write both numbers down; Step 6 must match them exactly.

- [ ] **Step 2: Move the directories with git**

`git mv` so history follows the files.

```bash
cd /Users/nico/projects/adobe_mcp
mkdir -p packages
git mv mcp packages/photo-index
git mv phase_1/extractor extractor
git mv phase_1/specif.md docs/phase-1-spec.md
rmdir phase_1
```

- [ ] **Step 3: Fix the one absolute path that breaks**

`.mcp.json` names the server by absolute path. Nothing else in the codebase
does — the two `import.meta.url` references in
`packages/photo-index/src/content/build.ts:44` and
`packages/photo-index/src/index/build.ts:296` are relative to their own file
and survive the move untouched.

```json
{
  "mcpServers": {
    "adobe-lightroom": {
      "type": "stdio",
      "command": "/Users/nico/projects/adobe_mcp/packages/photo-index/node_modules/.bin/tsx",
      "args": [
        "/Users/nico/projects/adobe_mcp/packages/photo-index/src/index.ts"
      ],
      "env": {}
    }
  }
}
```

- [ ] **Step 4: Update the layout section of CLAUDE.md**

Replace the ```` ``` ```` block at `CLAUDE.md:16-22` with:

```
CLAUDE.md            this file — project context, kept current
mcp_spec.md          MCP server specification
content_index_spec.md  visual content layer specification
packages/
  photo-index/       phases 2-3 — the photo index and its MCP server
  documents/         phase 4 — the written record
  dating/            phase 4 — dates and positions for undated photos
extractor/           phase 1 tooling (TypeScript), feature-complete
data/annotations/    hand-authored facts, JSONL, the one irreplaceable directory
docs/                specs, plans, scans (gitignored), page images (gitignored)
```

And replace the line `` `mcp/` holds nothing but code. Any MCP documentation goes in `mcp_spec.md`. `` with:

```
Packages hold code only. Documentation lives in `docs/` and in the `*_spec.md`
files at the root.
```

- [ ] **Step 5: Verify the Swift helper still resolves**

`build.ts` finds the binary at `../../tools/bin/contentpass` relative to
`src/content/`. After the move that is `packages/photo-index/tools/bin/contentpass`.

```bash
ls packages/photo-index/tools/bin/contentpass
```

Expected: the file exists. If it does not, run `packages/photo-index/tools/build.sh`.

- [ ] **Step 6: Run both suites and compare to the baseline**

```bash
cd packages/photo-index && npm test 2>&1 | tail -3 && npx tsc --noEmit
cd ../../extractor && npm test 2>&1 | tail -3 && npx tsc --noEmit
```

Expected: exactly the same counts as Step 1 — 80 and 99 — and no TypeScript errors. A different number means the move broke something; fix it before committing.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "refactor: reorganise into a monorepo

mcp/ becomes packages/photo-index/ and phase_1/extractor/ becomes extractor/.
The layout stopped describing its own contents once mcp/ grew a content pass
and a Swift helper, and phase 4 adds two more packages beside it.

A rename and one path fix, nothing else. The only absolute path in the tree was
.mcp.json; the two import.meta.url references are relative to their own file and
survive untouched. 80 and 99 tests green before and after."
```

---

### Task 2: The documents store

**Files:**
- Create: `packages/documents/package.json`
- Create: `packages/documents/tsconfig.json`
- Create: `packages/documents/vitest.config.ts`
- Create: `packages/documents/src/config.ts`
- Create: `packages/documents/src/schema.ts`
- Create: `packages/documents/src/store.ts`
- Test: `packages/documents/src/store.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `paths.documentsDb(config): string`, `paths.pageImages(config): string`, `paths.scans(config): string`
  - `openDocumentStore(path: string): Database.Database`
  - `putDocument(db, row: DocumentRow): void`, `putPage(db, row: PageRow): void`, `putPassage(db, row: PassageRow): void`
  - `DocumentRow`, `PageRow`, `PassageRow` interfaces

- [ ] **Step 1: Create the package manifest**

`packages/documents/package.json`:

```json
{
  "name": "@adobe-mcp/documents",
  "private": true,
  "type": "module",
  "scripts": {
    "ingest-web": "tsx src/cli.ts ingest-web",
    "extract-pages": "tsx src/cli.ts extract-pages",
    "transcribe": "tsx src/cli.ts transcribe",
    "parse-log": "tsx src/cli.ts parse-log",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "dependencies": {
    "better-sqlite3": "^11.5.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.11",
    "@types/node": "^22.9.0",
    "tsx": "^4.19.2",
    "typescript": "^5.6.3",
    "vitest": "^3.2.7"
  }
}
```

Copy `tsconfig.json` and `vitest.config.ts` verbatim from `packages/photo-index/`.

```bash
cd packages/documents
cp ../photo-index/tsconfig.json ../photo-index/vitest.config.ts .
npm install
```

- [ ] **Step 2: Write the config**

`packages/documents/src/config.ts`:

```ts
import path from 'node:path';

export interface Config {
  /** Repository root, which holds docs/ and data/. */
  readonly repoRoot: string;
  /** Phase 1's export root, holding work/. */
  readonly targetRoot: string;
}

const DEFAULT_TARGET = '/Volumes/OWC Envoy Ultra/Pictures/lightroom';

export function loadConfig(): Config {
  return {
    repoRoot: process.env['LR_REPO'] ?? path.resolve(import.meta.dirname, '../../..'),
    targetRoot: process.env['LR_TARGET'] ?? DEFAULT_TARGET,
  };
}

export const paths = {
  /** Derived and rebuildable, like every other db under work/. */
  documentsDb: (c: Config): string => path.join(c.targetRoot, 'work', 'documents.db'),
  /** One image per PDF page. Gitignored, rebuilt by tools/bin/pdfpages. */
  pageImages: (c: Config): string => path.join(c.repoRoot, 'docs', 'pages'),
  /** The scanned PDFs. Read-only to this package. */
  scans: (c: Config): string => path.join(c.repoRoot, 'docs'),
  /** Hand-authored facts. The one directory whose loss cannot be repaired. */
  annotations: (c: Config): string => path.join(c.repoRoot, 'data', 'annotations'),
};
```

- [ ] **Step 3: Write the schema**

`packages/documents/src/schema.ts`:

```ts
/**
 * The written record, derived and rebuildable.
 *
 * A page is an ENTITY, not a column on `passages`. A project will associate
 * pages, the app will display them, and a person will type in what the
 * transcription could not read — all three need something stable to point at.
 *
 * One scanned image is often a SPREAD of two leaves, and in the logbook the two
 * halves are one unit: the free notes above comment on the period the ruled
 * table below covers. `region` separates them logically without cropping files.
 */
export const DOCUMENTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS documents(
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  author     TEXT,
  sourcePath TEXT NOT NULL,
  pageCount  INTEGER,
  sha256     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pages(
  id         TEXT PRIMARY KEY,
  documentId TEXT NOT NULL REFERENCES documents(id),
  ordinal    INTEGER NOT NULL,
  label      TEXT,
  imagePath  TEXT NOT NULL,
  region     TEXT,
  rotation   INTEGER NOT NULL DEFAULT 0,
  width      INTEGER NOT NULL,
  height     INTEGER NOT NULL,
  startAt    TEXT, endAt   TEXT,
  startLat   REAL, startLon REAL,
  endLat     REAL, endLon   REAL
);

CREATE INDEX IF NOT EXISTS pages_span ON pages(documentId, startAt, endAt);

CREATE TABLE IF NOT EXISTS passages(
  id         TEXT PRIMARY KEY,
  documentId TEXT NOT NULL REFERENCES documents(id),
  pageId     TEXT REFERENCES pages(id),
  ordinal    INTEGER NOT NULL,
  text       TEXT NOT NULL,
  dateFrom   TEXT, dateTo TEXT,
  confidence TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS passages_page ON passages(pageId, ordinal);

CREATE VIRTUAL TABLE IF NOT EXISTS passages_fts USING fts5(
  text, title, content='', tokenize='unicode61 remove_diacritics 2'
);
`;
```

- [ ] **Step 4: Write the failing store test**

`packages/documents/src/store.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDocumentStore, putDocument, putPage, putPassage } from './store.ts';

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'documents-test-'));
  dbPath = path.join(dir, 'documents.db');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const doc = {
  id: 'logbook', kind: 'handwritten' as const, title: 'Journal du bord',
  author: 'Nicolas CUVILLIER', sourcePath: 'docs/journal de bord/x.pdf',
  pageCount: 24, sha256: 'abc',
};

describe('the documents store', () => {
  it('round-trips a document, a page and a passage', () => {
    const db = openDocumentStore(dbPath);
    putDocument(db, doc);
    putPage(db, {
      id: 'logbook/p007', documentId: 'logbook', ordinal: 7,
      imagePath: 'docs/pages/journal-de-bord/p007.jpg',
      width: 792, height: 1304, rotation: 0,
    });
    putPassage(db, {
      id: 'logbook/p007/1', documentId: 'logbook', pageId: 'logbook/p007',
      ordinal: 1, text: 'Noël passé en Algarve.', confidence: 'transcribed',
    });
    const row = db.prepare('SELECT text, pageId FROM passages WHERE id = ?').get('logbook/p007/1');
    expect(row).toEqual({ text: 'Noël passé en Algarve.', pageId: 'logbook/p007' });
    db.close();
  });

  it('re-running an ingest updates rather than duplicating', () => {
    // The whole pipeline is rebuildable, so every writer must be idempotent:
    // a second run must leave one row, not two.
    const db = openDocumentStore(dbPath);
    putDocument(db, doc);
    putDocument(db, { ...doc, title: 'Journal de bord' });
    const rows = db.prepare('SELECT title FROM documents').all();
    expect(rows).toEqual([{ title: 'Journal de bord' }]);
    db.close();
  });

  it('keeps a page span null until log entries fill it', () => {
    const db = openDocumentStore(dbPath);
    putDocument(db, doc);
    putPage(db, {
      id: 'logbook/p001', documentId: 'logbook', ordinal: 1,
      imagePath: 'x.jpg', width: 792, height: 1304, rotation: 0,
    });
    const row = db.prepare('SELECT startAt, startLat FROM pages WHERE id = ?').get('logbook/p001');
    expect(row).toEqual({ startAt: null, startLat: null });
    db.close();
  });
});
```

- [ ] **Step 5: Run the test to verify it fails**

Run: `cd packages/documents && npx vitest run src/store.test.ts`
Expected: FAIL — `Cannot find module './store.ts'`.

- [ ] **Step 6: Write the store**

`packages/documents/src/store.ts`:

```ts
import Database from 'better-sqlite3';
import { DOCUMENTS_SCHEMA } from './schema.ts';

export interface DocumentRow {
  readonly id: string;
  readonly kind: 'handwritten' | 'typed' | 'html';
  readonly title: string;
  readonly author: string | null;
  readonly sourcePath: string;
  readonly pageCount: number | null;
  readonly sha256: string;
}

export interface PageRow {
  readonly id: string;
  readonly documentId: string;
  readonly ordinal: number;
  readonly imagePath: string;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly label?: string | null;
  readonly region?: string | null;
}

export interface PassageRow {
  readonly id: string;
  readonly documentId: string;
  readonly pageId: string | null;
  readonly ordinal: number;
  readonly text: string;
  readonly dateFrom?: string | null;
  readonly dateTo?: string | null;
  readonly confidence: 'transcribed' | 'reviewed' | 'uncertain';
}

export function openDocumentStore(path: string): Database.Database {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(DOCUMENTS_SCHEMA);
  return db;
}

/** Read-only handle, for anything that must not be able to write. */
export function openDocumentReader(path: string): Database.Database {
  return new Database(path, { readonly: true, fileMustExist: true });
}

export function putDocument(db: Database.Database, row: DocumentRow): void {
  db.prepare(
    `INSERT INTO documents(id, kind, title, author, sourcePath, pageCount, sha256)
     VALUES (@id, @kind, @title, @author, @sourcePath, @pageCount, @sha256)
     ON CONFLICT(id) DO UPDATE SET
       kind = excluded.kind, title = excluded.title, author = excluded.author,
       sourcePath = excluded.sourcePath, pageCount = excluded.pageCount,
       sha256 = excluded.sha256`,
  ).run({ ...row, author: row.author ?? null, pageCount: row.pageCount ?? null });
}

export function putPage(db: Database.Database, row: PageRow): void {
  // The span columns are deliberately absent from the update list: they are
  // derived from log_entries by a later pass, and re-ingesting the images must
  // not wipe them.
  db.prepare(
    `INSERT INTO pages(id, documentId, ordinal, label, imagePath, region, rotation, width, height)
     VALUES (@id, @documentId, @ordinal, @label, @imagePath, @region, @rotation, @width, @height)
     ON CONFLICT(id) DO UPDATE SET
       ordinal = excluded.ordinal, label = excluded.label, imagePath = excluded.imagePath,
       region = excluded.region, rotation = excluded.rotation,
       width = excluded.width, height = excluded.height`,
  ).run({ ...row, label: row.label ?? null, region: row.region ?? null });
}

export function putPassage(db: Database.Database, row: PassageRow): void {
  db.prepare(
    `INSERT INTO passages(id, documentId, pageId, ordinal, text, dateFrom, dateTo, confidence)
     VALUES (@id, @documentId, @pageId, @ordinal, @text, @dateFrom, @dateTo, @confidence)
     ON CONFLICT(id) DO UPDATE SET
       pageId = excluded.pageId, ordinal = excluded.ordinal, text = excluded.text,
       dateFrom = excluded.dateFrom, dateTo = excluded.dateTo,
       confidence = excluded.confidence`,
  ).run({ ...row, dateFrom: row.dateFrom ?? null, dateTo: row.dateTo ?? null });
}
```

- [ ] **Step 7: Run the tests**

Run: `npx vitest run src/store.test.ts && npx tsc --noEmit`
Expected: 3 passed, no type errors.

- [ ] **Step 8: Commit**

```bash
git add packages/documents
git commit -m "feat(documents): the written-record store

A page is an entity rather than a column on passages, because a project will
reference one, the app will display one, and an annotation will attach to one.
Its span columns are filled by a later pass and deliberately excluded from the
page upsert, so re-extracting the images cannot wipe them."
```

---

### Task 3: Page extraction into the store

The Swift extractor already exists and has produced `docs/pages/`. This task
reads its manifest into the `pages` table.

**Files:**
- Create: `packages/documents/src/pdf.ts`
- Create: `packages/documents/src/hash.ts`
- Create: `packages/documents/src/cli.ts`
- Test: `packages/documents/src/pdf.test.ts`

**Interfaces:**
- Consumes: `PageRow`, `putPage`, `putDocument`, `openDocumentStore` from Task 2.
- Produces: `readPageManifest(manifestPath: string): PageManifest`, `ingestPages(db, documentId, manifestPath): number`

- [ ] **Step 1: Write the failing test**

`packages/documents/src/pdf.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDocumentStore, putDocument } from './store.ts';
import { ingestPages, readPageManifest } from './pdf.ts';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-test-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const MANIFEST = {
  document: 'journal-de-bord',
  source: 'FunFun-j de bord.pdf',
  pages: [
    { page: 1, file: 'journal-de-bord/p001.jpg', width: 830, height: 1300, rotation: 0, boxWidthPt: 156, boxHeightPt: 241 },
    { page: 2, file: 'journal-de-bord/p002.jpg', width: 774, height: 1267, rotation: 0, boxWidthPt: 612, boxHeightPt: 1008 },
  ],
};

describe('page ingestion', () => {
  it('reads a manifest written by pdfpages', () => {
    const p = path.join(dir, 'pages.json');
    fs.writeFileSync(p, JSON.stringify(MANIFEST));
    const m = readPageManifest(p);
    expect(m.document).toBe('journal-de-bord');
    expect(m.pages).toHaveLength(2);
    expect(m.pages[0]).toMatchObject({ page: 1, width: 830, height: 1300 });
  });

  it('writes one pages row per manifest entry, with a stable id', () => {
    const p = path.join(dir, 'pages.json');
    fs.writeFileSync(p, JSON.stringify(MANIFEST));
    const db = openDocumentStore(path.join(dir, 'documents.db'));
    putDocument(db, {
      id: 'logbook', kind: 'handwritten', title: 'Journal du bord', author: null,
      sourcePath: 'x.pdf', pageCount: 2, sha256: 'abc',
    });
    expect(ingestPages(db, 'logbook', p)).toBe(2);
    const rows = db.prepare('SELECT id, ordinal, imagePath, width FROM pages ORDER BY ordinal').all();
    expect(rows).toEqual([
      { id: 'logbook/p001', ordinal: 1, imagePath: 'journal-de-bord/p001.jpg', width: 830 },
      { id: 'logbook/p002', ordinal: 2, imagePath: 'journal-de-bord/p002.jpg', width: 774 },
    ]);
    db.close();
  });

  it('re-ingesting preserves a span that a later pass filled', () => {
    // Re-running extraction must not undo the logbook parse. This is the
    // property putPage's excluded columns exist for; assert it end to end.
    const p = path.join(dir, 'pages.json');
    fs.writeFileSync(p, JSON.stringify(MANIFEST));
    const db = openDocumentStore(path.join(dir, 'documents.db'));
    putDocument(db, {
      id: 'logbook', kind: 'handwritten', title: 'x', author: null,
      sourcePath: 'x.pdf', pageCount: 2, sha256: 'abc',
    });
    ingestPages(db, 'logbook', p);
    db.prepare("UPDATE pages SET startAt = '1999-12-04T00:00:00Z' WHERE id = 'logbook/p001'").run();
    ingestPages(db, 'logbook', p);
    const row = db.prepare("SELECT startAt FROM pages WHERE id = 'logbook/p001'").get();
    expect(row).toEqual({ startAt: '1999-12-04T00:00:00Z' });
    db.close();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/pdf.test.ts`
Expected: FAIL — `Cannot find module './pdf.ts'`.

- [ ] **Step 3: Write the implementation**

`packages/documents/src/pdf.ts`:

```ts
import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { putPage } from './store.ts';

export interface ManifestPage {
  readonly page: number;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly boxWidthPt: number;
  readonly boxHeightPt: number;
}

export interface PageManifest {
  readonly document: string;
  readonly source: string;
  readonly pages: readonly ManifestPage[];
}

/** Reads the JSON `tools/bin/pdfpages` writes beside the images. */
export function readPageManifest(manifestPath: string): PageManifest {
  const raw: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const m = raw as PageManifest;
  if (!Array.isArray(m.pages)) throw new Error(`no pages array in ${manifestPath}`);
  return m;
}

/**
 * One `pages` row per PDF page.
 *
 * The id is `<documentId>/pNNN`, zero-padded so lexical order matches page
 * order — ids end up in filenames, log lines and annotation targets, and a
 * sort that disagrees with the notebook is a lasting nuisance.
 */
export function ingestPages(
  db: Database.Database,
  documentId: string,
  manifestPath: string,
): number {
  const manifest = readPageManifest(manifestPath);
  const run = db.transaction((pages: readonly ManifestPage[]) => {
    for (const p of pages) {
      putPage(db, {
        id: `${documentId}/p${String(p.page).padStart(3, '0')}`,
        documentId,
        ordinal: p.page,
        imagePath: p.file,
        width: p.width,
        height: p.height,
        rotation: p.rotation,
      });
    }
  });
  run(manifest.pages);
  return manifest.pages.length;
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/pdf.test.ts && npx tsc --noEmit`
Expected: 3 passed, no type errors.

- [ ] **Step 5: Write the CLI entry point**

`packages/documents/src/cli.ts`:

```ts
#!/usr/bin/env -S npx tsx
import path from 'node:path';
import { loadConfig, paths } from './config.ts';
import { ingestPages } from './pdf.ts';
import { openDocumentStore, putDocument } from './store.ts';
import { sha256File } from './hash.ts';

/** The scanned documents, and where their images landed. */
const SCANNED = [
  {
    id: 'logbook', slug: 'journal-de-bord', title: 'Journal du bord',
    pdf: 'journal de bord/FunFun-j de bord.pdf',
  },
  {
    id: 'ma-vie', slug: 'ma-vie', title: 'Ma vie',
    pdf: 'ma vie/FunFun ma vie.pdf',
  },
] as const;

function extractPages(): void {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  try {
    for (const doc of SCANNED) {
      const pdfPath = path.join(paths.scans(config), doc.pdf);
      const manifest = path.join(paths.pageImages(config), doc.slug, 'pages.json');
      putDocument(db, {
        id: doc.id, kind: 'handwritten', title: doc.title, author: null,
        sourcePath: doc.pdf, pageCount: null, sha256: sha256File(pdfPath),
      });
      const n = ingestPages(db, doc.id, manifest);
      db.prepare('UPDATE documents SET pageCount = ? WHERE id = ?').run(n, doc.id);
      process.stdout.write(`${doc.id}: ${n} pages\n`);
    }
  } finally {
    db.close();
  }
}

const command = process.argv[2];
if (command === 'extract-pages') extractPages();
else {
  process.stderr.write('usage: cli.ts extract-pages\n');
  process.exitCode = 1;
}
```

`packages/documents/src/hash.ts`:

```ts
import crypto from 'node:crypto';
import fs from 'node:fs';

/** Identifies a source file, so a re-scan is detectable rather than silent. */
export function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}
```

- [ ] **Step 6: Run it against the real scans**

```bash
cd packages/documents && npm run extract-pages
```

Expected:

```
logbook: 52 pages
ma-vie: 103 pages
```

Then confirm the rows landed:

```bash
sqlite3 "/Volumes/OWC Envoy Ultra/Pictures/lightroom/work/documents.db" \
  "SELECT documentId, COUNT(*), MIN(width), MAX(width) FROM pages GROUP BY 1;"
```

Expected: `logbook|52|...` and `ma-vie|103|...`, widths in the 660-1100 px range.

- [ ] **Step 7: Commit**

```bash
git add packages/documents
git commit -m "feat(documents): ingest scanned pages into the store

One pages row per PDF page, ids zero-padded so lexical order matches page order.
Re-running extraction preserves a span an earlier logbook parse filled, which
the third test asserts end to end rather than trusting the upsert's column list."
```

---

### Task 4: The typed narratives

Six HTML pages and five Word files, the same text in two shapes. The HTML wins:
it is complete, needs no converter, and is immune to the OLE damage in
`04-Venezuela 01.doc`.

**Files:**
- Create: `packages/documents/src/html.ts`
- Test: `packages/documents/src/html.test.ts`
- Modify: `packages/documents/src/cli.ts` (add the `ingest-web` command)

**Interfaces:**
- Consumes: `putDocument`, `putPassage`, `openDocumentStore` from Task 2; `sha256File` from Task 3.
- Produces: `readHtml(filePath: string): string`, `splitParagraphs(text: string): string[]`, `ingestHtml(db, spec: HtmlSource): number`

- [ ] **Step 1: Write the failing test**

`packages/documents/src/html.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readHtml, splitParagraphs } from './html.ts';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'html-test-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('readHtml', () => {
  it('decodes cp1252, so a typographic apostrophe survives', () => {
    // The site declares no charset. Read as latin-1, byte 0x92 becomes a control
    // character and vanishes: "d'un cyclone" reads "dun cyclone". The text still
    // looks fine, which is what makes the mistake survive a casual check.
    const p = path.join(dir, 'a.htm');
    fs.writeFileSync(p, Buffer.from([
      ...Buffer.from('<html><body><p>le nom d', 'latin1'),
      0x92,
      ...Buffer.from('un cyclone</p></body></html>', 'latin1'),
    ]));
    expect(readHtml(p)).toContain('le nom d’un cyclone');
  });

  it('strips tags, script and style but keeps the words', () => {
    const p = path.join(dir, 'b.htm');
    fs.writeFileSync(p, '<html><head><style>p{color:red}</style></head>' +
      '<body><script>var x=1</script><p>Bonjour</p><p>Au revoir</p></body></html>', 'latin1');
    const text = readHtml(p);
    expect(text).toContain('Bonjour');
    expect(text).toContain('Au revoir');
    expect(text).not.toContain('color');
    expect(text).not.toContain('var x');
  });

  it('resolves html entities', () => {
    const p = path.join(dir, 'c.htm');
    fs.writeFileSync(p, '<p>rest&eacute;s &agrave; Trinidad &amp; Tobago</p>', 'latin1');
    expect(readHtml(p)).toContain('restés à Trinidad & Tobago');
  });
});

describe('splitParagraphs', () => {
  it('splits on blank lines and drops empties', () => {
    expect(splitParagraphs('un\n\ndeux\n\n\n\ntrois\n\n')).toEqual(['un', 'deux', 'trois']);
  });

  it('keeps a paragraph whole even when it wraps', () => {
    expect(splitParagraphs('une phrase\nqui continue\n\nautre')).toEqual([
      'une phrase qui continue', 'autre',
    ]);
  });

  it('drops navigation crumbs, which every FrontPage page repeats', () => {
    // Every page ends with the same nav bar; ingesting it would put the whole
    // site's table of contents into eleven passages.
    const text = 'Le vrai texte du récit.\n\nAccueil | 1958-1998 | 1998-1999 | Photos | Favoris';
    expect(splitParagraphs(text)).toEqual(['Le vrai texte du récit.']);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/html.test.ts`
Expected: FAIL — `Cannot find module './html.ts'`.

- [ ] **Step 3: Write the implementation**

`packages/documents/src/html.ts`:

```ts
import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { putDocument, putPassage } from './store.ts';
import { sha256File } from './hash.ts';

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â',
  ccedil: 'ç', ugrave: 'ù', ucirc: 'û', icirc: 'î', ocirc: 'ô',
  euml: 'ë', iuml: 'ï', ouml: 'ö', uuml: 'ü', deg: '°', laquo: '«', raquo: '»',
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/gu, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/giu, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z]+);/giu, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
}

/**
 * Reads a FrontPage page as text.
 *
 * **cp1252, never latin-1.** No page declares a charset. In latin-1 the
 * typographic apostrophe (byte 0x92) decodes to a C1 control character and
 * disappears on output — `d’un cyclone` silently becomes `dun cyclone`, and the
 * result reads plausibly enough to pass an eyeball check.
 */
export function readHtml(filePath: string): string {
  const raw = new TextDecoder('windows-1252').decode(fs.readFileSync(filePath));
  const stripped = raw
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(p|div|tr|h[1-6])>/giu, '\n\n')
    .replace(/<[^>]+>/gu, ' ');
  return decodeEntities(stripped)
    .replace(/[ \t ]+/gu, ' ')
    .replace(/ *\n */gu, '\n')
    .trim();
}

/** The nav bar every page repeats, which is a table of contents, not prose. */
const NAV = /Accueil\s*\|/u;

/** A paragraph is a run of lines between blank lines, rewrapped to one line. */
export function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/u)
    .map((p) => p.replace(/\n/gu, ' ').replace(/ {2,}/gu, ' ').trim())
    .filter((p) => p.length > 0 && !NAV.test(p));
}

export interface HtmlSource {
  readonly id: string;
  readonly title: string;
  readonly filePath: string;
  readonly relPath: string;
}

/** Typed prose needs no transcription, so it lands `reviewed` straight away. */
export function ingestHtml(db: Database.Database, source: HtmlSource): number {
  const paragraphs = splitParagraphs(readHtml(source.filePath));
  const run = db.transaction(() => {
    putDocument(db, {
      id: source.id, kind: 'html', title: source.title,
      author: 'Nicolas CUVILLIER', sourcePath: source.relPath,
      pageCount: null, sha256: sha256File(source.filePath),
    });
    paragraphs.forEach((text, i) => {
      putPassage(db, {
        id: `${source.id}/${String(i + 1).padStart(3, '0')}`,
        documentId: source.id, pageId: null, ordinal: i + 1,
        text, confidence: 'reviewed',
      });
    });
  });
  run();
  return paragraphs.length;
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/html.test.ts && npx tsc --noEmit`
Expected: 6 passed, no type errors.

- [ ] **Step 5: Add the CLI command**

In `packages/documents/src/cli.ts`, add above the command dispatch:

```ts
import { ingestHtml } from './html.ts';

/** The six narrative pages under docs/web_site/1999/, in voyage order. */
const NARRATIVES = [
  { id: 'web/funfun1', title: 'Funiculi Funicula', rel: 'web_site/1999/funfun1.htm' },
  { id: 'web/transat', title: 'La Transat', rel: 'web_site/1999/Transat.htm' },
  { id: 'web/caraibe', title: 'Caraïbes', rel: 'web_site/1999/Caraibe.htm' },
  { id: 'web/trinidad', title: 'Vers Trinidad', rel: 'web_site/1999/VersTrinidad.htm' },
  { id: 'web/venez01', title: 'Venezuela 1', rel: 'web_site/1999/Venez01.htm' },
  { id: 'web/venez02', title: 'Venezuela 2', rel: 'web_site/1999/Venez02.htm' },
] as const;

function ingestWeb(): void {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  try {
    let total = 0;
    for (const n of NARRATIVES) {
      const filePath = path.join(paths.scans(config), n.rel);
      const count = ingestHtml(db, { id: n.id, title: n.title, filePath, relPath: n.rel });
      process.stdout.write(`${n.id}: ${count} passages\n`);
      total += count;
    }
    process.stdout.write(`${total} passages from ${NARRATIVES.length} narratives\n`);
  } finally {
    db.close();
  }
}
```

And extend the dispatch:

```ts
if (command === 'extract-pages') extractPages();
else if (command === 'ingest-web') ingestWeb();
else {
  process.stderr.write('usage: cli.ts extract-pages | ingest-web\n');
  process.exitCode = 1;
}
```

- [ ] **Step 6: Run it against the real site**

```bash
npm run ingest-web
```

Expected: six lines, and a total in the region of 150-250 passages for ~16 500 words.

Spot-check that the apostrophes survived, which is the whole point of the cp1252 decision:

```bash
sqlite3 "/Volumes/OWC Envoy Ultra/Pictures/lightroom/work/documents.db" \
  "SELECT COUNT(*) FROM passages WHERE text LIKE '%’%';"
```

Expected: a non-zero count. Zero means the decoder fell back to latin-1.

- [ ] **Step 7: Commit**

```bash
git add packages/documents
git commit -m "feat(documents): ingest the typed narratives

cp1252, never latin-1: the site declares no charset, and in latin-1 the
typographic apostrophe decodes to a control character and vanishes, turning
d'un cyclone into dun cyclone. The text still reads plausibly, which is what
makes the mistake survive a casual check.

Prefers the six HTML pages over the five Word files: same text, no converter
needed, and immune to the OLE damage in 04-Venezuela 01.doc."
```

---

### Task 5: Position parsing

Small, self-contained, and the single place a misreading turns into a wrong
place on a map. Worth its own task and its own gate.

**Files:**
- Create: `packages/documents/src/position.ts`
- Test: `packages/documents/src/position.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `parseDegreesMinutes(raw: string): number`, `formatDegreesMinutes(value: number, axis: 'lat' | 'lon'): string`, `parsePositionPair(raw: string): { lat: number; lon: number } | null`

- [ ] **Step 1: Write the failing test**

`packages/documents/src/position.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { formatDegreesMinutes, parseDegreesMinutes, parsePositionPair } from './position.ts';

describe('parseDegreesMinutes', () => {
  it('reads degrees and minutes, not decimal degrees', () => {
    // 14.25N is 14 degrees 25 minutes = 14.4167, NOT 14.25.
    expect(parseDegreesMinutes('14.25N')).toBeCloseTo(14 + 25 / 60, 6);
  });

  it('reads tenths of a minute', () => {
    expect(parseDegreesMinutes('14.43.9N')).toBeCloseTo(14 + 43.9 / 60, 6);
  });

  it('makes south and west negative', () => {
    expect(parseDegreesMinutes('41.55W')).toBeCloseTo(-(41 + 55 / 60), 6);
    expect(parseDegreesMinutes('10.30S')).toBeCloseTo(-(10 + 30 / 60), 6);
  });

  it('tolerates the spacing the logbook actually uses', () => {
    expect(parseDegreesMinutes('38.40.9 N')).toBeCloseTo(38 + 40.9 / 60, 6);
    expect(parseDegreesMinutes(' 15 02 N ')).toBeCloseTo(15 + 2 / 60, 6);
  });

  it('rejects minutes of 60 or more, which prove it is not this format', () => {
    // The sequence 14.54N -> 15.02N on page 24 is the evidence for the format:
    // minutes roll over at 60. A value of 14.75N would mean the page was read
    // as decimal, and silently accepting it puts the boat 48 km away.
    expect(() => parseDegreesMinutes('14.75N')).toThrow(/minutes/u);
    expect(() => parseDegreesMinutes('14.60N')).toThrow(/minutes/u);
  });

  it('rejects a string it cannot understand rather than guessing', () => {
    expect(() => parseDegreesMinutes('N Alcantara')).toThrow(/unparseable/u);
    expect(() => parseDegreesMinutes('')).toThrow(/unparseable/u);
  });
});

describe('parsePositionPair', () => {
  it('reads the two halves of a Position cell', () => {
    expect(parsePositionPair('14.25N 41.55W')).toEqual({
      lat: 14 + 25 / 60, lon: -(41 + 55 / 60),
    });
  });

  it('returns null for a place name, which the column holds before Aug 1999', () => {
    // Early pages put "N Alcantara" or "Arrivée Cascais" in the Position column.
    // That is not a failure to parse, it is a different kind of entry.
    expect(parsePositionPair('N Alcantara')).toBeNull();
    expect(parsePositionPair('Sortie Alcantara / Arrivée Cascais')).toBeNull();
  });

  it('returns null rather than half a position', () => {
    expect(parsePositionPair('14.25N')).toBeNull();
  });
});

describe('formatDegreesMinutes', () => {
  it('round-trips a parsed value', () => {
    expect(formatDegreesMinutes(parseDegreesMinutes('14.43.9N'), 'lat')).toBe('14.43.9N');
    expect(formatDegreesMinutes(parseDegreesMinutes('41.55W'), 'lon')).toBe('41.55.0W');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/position.test.ts`
Expected: FAIL — `Cannot find module './position.ts'`.

- [ ] **Step 3: Write the implementation**

`packages/documents/src/position.ts`:

```ts
/**
 * Positions in this logbook are DEGREES AND MINUTES, never decimal degrees.
 *
 * `14.43.9N` is 14°43.9′N. The proof is on page 24: the column runs `14.54N`
 * then `15.02N`, minutes rolling over from 54 to 02 as the degree increments.
 * Read as decimal that pair is 48 km wrong and looks entirely reasonable, which
 * is why this module rejects minutes ≥ 60 rather than trusting the caller.
 */
const DM = /^\s*(\d{1,3})[.\s](\d{1,2})(?:[.\s](\d))?\s*([NSEW])\s*$/iu;

export function parseDegreesMinutes(raw: string): number {
  const m = DM.exec(raw);
  if (m === null) throw new Error(`unparseable position: ${JSON.stringify(raw)}`);
  const degrees = Number(m[1]);
  const minutes = Number(m[2]) + (m[3] === undefined ? 0 : Number(m[3]) / 10);
  if (minutes >= 60) {
    throw new Error(
      `minutes >= 60 in ${JSON.stringify(raw)} — this is not degrees-and-minutes, ` +
        'so it was probably read as decimal degrees',
    );
  }
  const value = degrees + minutes / 60;
  const hemisphere = (m[4] ?? '').toUpperCase();
  return hemisphere === 'S' || hemisphere === 'W' ? -value : value;
}

export function formatDegreesMinutes(value: number, axis: 'lat' | 'lon'): string {
  const negative = value < 0;
  const abs = Math.abs(value);
  const degrees = Math.floor(abs);
  const minutes = (abs - degrees) * 60;
  const whole = Math.floor(minutes);
  const tenths = Math.round((minutes - whole) * 10);
  const hemisphere = axis === 'lat' ? (negative ? 'S' : 'N') : (negative ? 'W' : 'E');
  return `${degrees}.${String(whole).padStart(2, '0')}.${tenths}${hemisphere}`;
}

/**
 * Reads a whole Position cell, or returns null.
 *
 * Null is a normal answer, not an error: before the August 1999 departure the
 * column holds place names (`N Alcantara`, `Arrivée Cascais`) rather than
 * coordinates. Those belong in `placeName`, and the caller decides which.
 */
export function parsePositionPair(raw: string): { lat: number; lon: number } | null {
  const candidates = raw.trim().match(/\d{1,3}[.\s]\d{1,2}(?:[.\s]\d)?\s*[NSEW]/giu) ?? [];
  if (candidates.length !== 2) return null;
  try {
    const [first, second] = candidates.map((c) => parseDegreesMinutes(c)) as [number, number];
    // Latitude is written first here, but the hemisphere letter is what settles
    // it — a cell reading "45.35W 15.02N" must not be read upside down.
    const latFirst = /[NS]\s*$/iu.test(candidates[0] as string);
    return latFirst ? { lat: first, lon: second } : { lat: second, lon: first };
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/position.test.ts && npx tsc --noEmit`
Expected: 10 passed, no type errors.

- [ ] **Step 5: Commit**

```bash
git add packages/documents/src/position.ts packages/documents/src/position.test.ts
git commit -m "feat(documents): parse degrees-and-minutes positions

14.43.9N is 14 deg 43.9 min, not 14.439. Page 24 proves the format by rolling
minutes over from 14.54N to 15.02N. Read as decimal that pair is 48 km wrong and
looks entirely reasonable, so minutes >= 60 raises rather than passing through.

A place name returns null rather than throwing: before the August 1999 departure
the Position column holds Arrivee Cascais, which is a different kind of entry
rather than a parse failure."
```

---

### Task 6: The plausibility check

**Files:**
- Create: `packages/documents/src/plausibility.ts`
- Test: `packages/documents/src/plausibility.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `haversineKm(a: Fix, b: Fix): number`, `checkRun(fixes: readonly Fix[], maxKnots?: number): Flag[]`, types `Fix { id, at, lat, lon }` and `Flag { fromId, toId, km, hours, knots }`

- [ ] **Step 1: Write the failing test**

`packages/documents/src/plausibility.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { checkRun, haversineKm, type Fix } from './plausibility.ts';

const fix = (id: string, at: string, lat: number, lon: number): Fix => ({ id, at, lat, lon });

describe('haversineKm', () => {
  it('measures a degree of latitude as about 111 km', () => {
    expect(haversineKm(fix('a', '', 0, 0), fix('b', '', 1, 0))).toBeCloseTo(111.2, 0);
  });

  it('shrinks a degree of longitude with the cosine of the latitude', () => {
    const atEquator = haversineKm(fix('a', '', 0, 0), fix('b', '', 0, 1));
    const at60 = haversineKm(fix('a', '', 60, 0), fix('b', '', 60, 1));
    expect(at60 / atEquator).toBeCloseTo(0.5, 2);
  });
});

describe('checkRun', () => {
  // Two real consecutive fixes from page 24 of the logbook: 3 hours apart,
  // 29 km, 5.3 knots — comfortably inside what the boat can do.
  const real: Fix[] = [
    fix('l1', '1999-12-04T00:00:00Z', 14 + 25 / 60, -(41 + 55 / 60)),
    fix('l2', '1999-12-04T03:00:00Z', 14 + 28 / 60, -(42 + 11 / 60)),
  ];

  it('passes a run the boat could actually sail', () => {
    expect(checkRun(real)).toEqual([]);
  });

  it('flags a jump that needs more than 15 knots', () => {
    const jumped = [real[0] as Fix, fix('l2', '1999-12-04T01:00:00Z', 14.5, -44)];
    const flags = checkRun(jumped);
    expect(flags).toHaveLength(1);
    expect(flags[0]?.fromId).toBe('l1');
    expect(flags[0]?.toId).toBe('l2');
    expect(flags[0]?.knots).toBeGreaterThan(15);
  });

  it('reports the numbers a person needs to judge, not a verdict', () => {
    // A flag cannot say WHICH value is wrong. In testing this check caught a
    // misread digit, a skipped row and a misread time; only a person can tell
    // those apart, so it hands over the evidence and stops.
    const flags = checkRun([real[0] as Fix, fix('l2', '1999-12-04T01:00:00Z', 14.5, -44)]);
    expect(flags[0]).toMatchObject({ fromId: 'l1', toId: 'l2' });
    expect(flags[0]?.km).toBeGreaterThan(0);
    expect(flags[0]?.hours).toBeCloseTo(1, 3);
  });

  it('ignores a pair with no elapsed time rather than dividing by zero', () => {
    const same = [
      fix('a', '1999-12-04T00:00:00Z', 14, -41),
      fix('b', '1999-12-04T00:00:00Z', 14.1, -41),
    ];
    expect(() => checkRun(same)).not.toThrow();
    expect(checkRun(same)).toHaveLength(1);
  });

  it('accepts a different ceiling', () => {
    expect(checkRun(real, 4)).toHaveLength(1);
    expect(checkRun(real, 15)).toHaveLength(0);
  });

  it('skips fixes with no position instead of treating them as the equator', () => {
    // Many rows record a time and a remark with no coordinate. Reading a missing
    // position as 0,0 would put the boat in the Gulf of Guinea and flag every
    // neighbour.
    const withGap: Fix[] = [
      real[0] as Fix,
      { id: 'l1b', at: '1999-12-04T01:00:00Z', lat: null, lon: null },
      real[1] as Fix,
    ];
    expect(checkRun(withGap)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/plausibility.test.ts`
Expected: FAIL — `Cannot find module './plausibility.ts'`.

- [ ] **Step 3: Write the implementation**

`packages/documents/src/plausibility.ts`:

```ts
export interface Fix {
  readonly id: string;
  readonly at: string;
  readonly lat: number | null;
  readonly lon: number | null;
}

export interface Flag {
  readonly fromId: string;
  readonly toId: string;
  readonly km: number;
  readonly hours: number;
  readonly knots: number;
}

const EARTH_KM = 6371;
const KM_PER_NM = 1.852;

/**
 * A boat under sail averages 5-8 knots and this one logged a 10-knot peak
 * (`Pointe à 10 noeuds au GPS`, page 24). 15 leaves headroom for a fast run
 * while still catching a misread degree of longitude, which is 107 km at this
 * latitude. A misread of ten minutes, 18 km, passes unnoticed — this is a guard
 * against gross error, not a proof of correctness.
 */
export const DEFAULT_MAX_KNOTS = 15;

export function haversineKm(a: Fix, b: Fix): number {
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const [aLat, aLon, bLat, bLon] = [a.lat ?? 0, a.lon ?? 0, b.lat ?? 0, b.lon ?? 0];
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Flags consecutive fixes that no boat could have sailed between.
 *
 * It does NOT say which of the two is wrong, and must not try: the same signal
 * comes from a misread digit, a row the transcription skipped, and a misread
 * time. It reports the pair and the arithmetic, and a person resolves it.
 */
export function checkRun(
  fixes: readonly Fix[],
  maxKnots: number = DEFAULT_MAX_KNOTS,
): Flag[] {
  const located = fixes.filter((f): f is Fix & { lat: number; lon: number } =>
    f.lat !== null && f.lon !== null);
  const flags: Flag[] = [];
  for (let i = 1; i < located.length; i += 1) {
    const from = located[i - 1] as Fix;
    const to = located[i] as Fix;
    const km = haversineKm(from, to);
    const hours = (Date.parse(to.at) - Date.parse(from.at)) / 3.6e6;
    // Zero or negative elapsed time is itself a fault — a duplicated or
    // out-of-order timestamp — so surface it rather than dividing by it.
    const knots = hours > 0 ? km / hours / KM_PER_NM : Number.POSITIVE_INFINITY;
    if (knots > maxKnots) flags.push({ fromId: from.id, toId: to.id, km, hours, knots });
  }
  return flags;
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/plausibility.test.ts && npx tsc --noEmit`
Expected: 8 passed, no type errors.

- [ ] **Step 5: Commit**

```bash
git add packages/documents/src/plausibility.ts packages/documents/src/plausibility.test.ts
git commit -m "feat(documents): flag fixes no boat could have sailed between

15 knots: the boat averages 5-8 and logged a 10-knot peak, so 15 leaves headroom
for a fast run while still catching a misread degree of longitude, 107 km at this
latitude. A misread ten minutes, 18 km, passes - this guards against gross error,
it does not prove correctness.

The check reports the pair and the arithmetic and stops. It cannot say which
value is wrong: in testing the same signal came from a misread digit, a skipped
row and a misread time, and only a person can tell those apart."
```

---

### Task 7: The vision client

**Files:**
- Create: `packages/documents/src/vision.ts`
- Test: `packages/documents/src/vision.test.ts`
- Modify: `packages/documents/package.json` (add `@anthropic-ai/sdk`)

**Interfaces:**
- Consumes: nothing.
- Produces: `transcribePage(imagePath: string, prompt: string, opts?: VisionOptions): Promise<string>`, `VisionOptions { model?: string; maxTokens?: number; client?: VisionClient }`, and the `VisionClient` interface tests substitute for.

- [ ] **Step 1: Add the dependency**

```bash
cd packages/documents && npm install @anthropic-ai/sdk
```

- [ ] **Step 2: Write the failing test**

`packages/documents/src/vision.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { transcribePage, type VisionClient } from './vision.ts';

let dir: string;
let img: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-test-'));
  img = path.join(dir, 'p001.jpg');
  fs.writeFileSync(img, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]));
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const stub = (reply: string): { client: VisionClient; seen: unknown[] } => {
  const seen: unknown[] = [];
  return {
    seen,
    client: {
      send: async (payload) => { seen.push(payload); return reply; },
    },
  };
};

describe('transcribePage', () => {
  it('sends the image as base64 with its media type and returns the reply', async () => {
    const { client, seen } = stub('Mercredi 4 Août 99.');
    const out = await transcribePage(img, 'transcris', { client });
    expect(out).toBe('Mercredi 4 Août 99.');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      mediaType: 'image/jpeg',
      prompt: 'transcris',
      base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]).toString('base64'),
    });
  });

  it('fails loudly on a missing file rather than sending an empty image', async () => {
    const { client } = stub('');
    await expect(transcribePage(path.join(dir, 'nope.jpg'), 'x', { client }))
      .rejects.toThrow(/nope\.jpg/u);
  });

  it('rejects a file type the API will not accept', async () => {
    const bad = path.join(dir, 'p001.tiff');
    fs.writeFileSync(bad, 'x');
    const { client } = stub('');
    await expect(transcribePage(bad, 'x', { client })).rejects.toThrow(/tiff/u);
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run src/vision.test.ts`
Expected: FAIL — `Cannot find module './vision.ts'`.

- [ ] **Step 4: Write the implementation**

`packages/documents/src/vision.ts`:

```ts
import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';

export interface VisionRequest {
  readonly base64: string;
  readonly mediaType: string;
  readonly prompt: string;
  readonly model: string;
  readonly maxTokens: number;
}

/** Injected so tests never reach the network and never need a key. */
export interface VisionClient {
  send(request: VisionRequest): Promise<string>;
}

export interface VisionOptions {
  readonly model?: string;
  readonly maxTokens?: number;
  readonly client?: VisionClient;
}

/** Handwriting is the hard case; accuracy is worth more than cost at 150 pages. */
const DEFAULT_MODEL = 'claude-opus-5';
const DEFAULT_MAX_TOKENS = 8192;

const MEDIA_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp',
};

class AnthropicClient implements VisionClient {
  private readonly api = new Anthropic();

  async send(request: VisionRequest): Promise<string> {
    const message = await this.api.messages.create({
      model: request.model,
      max_tokens: request.maxTokens,
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: request.mediaType as 'image/jpeg', data: request.base64 },
          },
          { type: 'text', text: request.prompt },
        ],
      }],
    });
    return message.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
  }
}

export async function transcribePage(
  imagePath: string,
  prompt: string,
  opts: VisionOptions = {},
): Promise<string> {
  if (!fs.existsSync(imagePath)) throw new Error(`No page image at ${imagePath}`);
  const ext = path.extname(imagePath).toLowerCase();
  const mediaType = MEDIA_TYPES[ext];
  if (mediaType === undefined) {
    throw new Error(`Cannot send ${ext} — the API accepts jpeg, png, gif and webp`);
  }
  const client = opts.client ?? new AnthropicClient();
  return client.send({
    base64: fs.readFileSync(imagePath).toString('base64'),
    mediaType,
    prompt,
    model: opts.model ?? DEFAULT_MODEL,
    maxTokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
  });
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/vision.test.ts && npx tsc --noEmit`
Expected: 3 passed, no type errors.

- [ ] **Step 6: Commit**

```bash
git add packages/documents
git commit -m "feat(documents): a vision client with an injectable transport

The client is an interface so every test runs offline and needs no API key; only
the CLI constructs the real one. Rejects an unsupported extension and a missing
file rather than sending an empty image and getting a confident hallucination
back."
```

---

### Task 8: Prose transcription

**Files:**
- Create: `packages/documents/src/prose.ts`
- Test: `packages/documents/src/prose.test.ts`

**Interfaces:**
- Consumes: `transcribePage`, `VisionClient` from Task 7; `putPassage`, `PassageRow` from Task 2.
- Produces: `PROSE_PROMPT: string`, `parseProseReply(reply: string): ProseResult`, `ProseResult { paragraphs: string[]; dateFrom: string | null; illegible: number }`

- [ ] **Step 1: Write the failing test**

`packages/documents/src/prose.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { PROSE_PROMPT, countIllegible, parseProseReply } from './prose.ts';

describe('PROSE_PROMPT', () => {
  it('demands a marker instead of a guess', () => {
    // A guess that reads well is worse than a marked hole: nothing downstream
    // can tell it from a real reading, and on a document nobody can re-derive,
    // a confident invention is permanent.
    expect(PROSE_PROMPT).toContain('[illisible');
    expect(PROSE_PROMPT.toLowerCase()).toContain('never guess');
  });

  it('warns that the page may be rotated or a spread', () => {
    expect(PROSE_PROMPT.toLowerCase()).toContain('rotated');
    expect(PROSE_PROMPT.toLowerCase()).toContain('spread');
  });

  it('asks for handwritten captions on pages that are otherwise all pasted images', () => {
    // Logbook p031 is postcards and a printed map with six handwritten captions
    // and a date. Those captions are the page's whole content — and a date
    // beside a place name is exactly what the dating pass brackets against.
    expect(PROSE_PROMPT.toLowerCase()).toContain('caption');
    expect(PROSE_PROMPT).toContain('handwriting');
  });
});

describe('parseProseReply', () => {
  it('reads the JSON the prompt asks for', () => {
    const reply = JSON.stringify({
      dateFrom: '1999-08-04',
      paragraphs: ['Nicolas a ramené ce matin la voiture Scénic', 'Déjeuner au Port'],
    });
    expect(parseProseReply(reply)).toEqual({
      dateFrom: '1999-08-04',
      paragraphs: ['Nicolas a ramené ce matin la voiture Scénic', 'Déjeuner au Port'],
      illegible: 0,
    });
  });

  it('tolerates the fenced code block a model tends to wrap JSON in', () => {
    const reply = '```json\n{"dateFrom":null,"paragraphs":["un"]}\n```';
    expect(parseProseReply(reply).paragraphs).toEqual(['un']);
  });

  it('counts illegible markers so a page can be triaged', () => {
    const reply = JSON.stringify({
      dateFrom: null,
      paragraphs: ['Départ [illisible:2mots] vers Cascais', 'RAS [illisible:1mot]'],
    });
    expect(parseProseReply(reply).illegible).toBe(2);
  });

  it('throws on a reply that is not JSON, rather than storing prose as one blob', () => {
    expect(() => parseProseReply('Mercredi 4 Août 99. Nicolas a ramené...'))
      .toThrow(/not JSON/u);
  });

  it('rejects a date that is not ISO, which a model will offer in French', () => {
    const reply = JSON.stringify({ dateFrom: '4 août 1999', paragraphs: ['x'] });
    expect(() => parseProseReply(reply)).toThrow(/ISO/u);
  });
});

describe('countIllegible', () => {
  it('counts every marker shape the prompt permits', () => {
    expect(countIllegible('a [illisible:1mot] b [illisible:3mots] c [illisible]')).toBe(3);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/prose.test.ts`
Expected: FAIL — `Cannot find module './prose.ts'`.

- [ ] **Step 3: Write the implementation**

`packages/documents/src/prose.ts`:

```ts
export const PROSE_PROMPT = `You are transcribing a page from a French family's
handwritten diary, kept aboard a sailing boat between 1998 and 2003.

Transcribe the handwritten prose on this page, verbatim, preserving the original
spelling and punctuation including any mistakes.

Rules:

1. NEVER guess a word. Where you cannot read something, write a marker in place:
   [illisible:1mot] for one word, [illisible:3mots] for three, [illisible] for a
   longer stretch. A plausible guess is worse than a marked hole, because nobody
   downstream can tell your guess from a real reading.
2. The image may be a SPREAD of two leaves, one above the other, separated by a
   spiral binding. Transcribe both, in reading order.
3. The image may be ROTATED. Read it whichever way up the writing runs.
4. Some pages carry a ruled table of navigation data. IGNORE it here; another
   pass handles it. Transcribe only free prose.
5. Pasted-in items — tickets, cards, printed clippings, postcards, maps — are
   not the diary. Do NOT transcribe their printed text. But DO transcribe any
   handwriting around or on them: captions naming a place or a person, a date
   written beside a photograph, a note in a margin.

   Some pages are ENTIRELY pasted images with handwritten captions and no other
   text. Those captions are the whole content of the page and are exactly what
   is wanted — a page reading "le 2.3.2000 / Little Jost Van Dyke / Trellis Bay
   - Beef Island / Peter Island - Deadman's Bay" must come back with those four
   lines, not as an empty page.
6. If the page carries a date heading, report it as ISO (YYYY-MM-DD). Years are
   written as two digits: 99 is 1999, 02 is 2002. If there is no date heading,
   report null.

Reply with JSON and nothing else:

{"dateFrom": "1999-08-04" or null,
 "paragraphs": ["first paragraph", "second paragraph"]}`;

export interface ProseResult {
  readonly dateFrom: string | null;
  readonly paragraphs: readonly string[];
  readonly illegible: number;
}

const ILLEGIBLE = /\[illisible(?::\d+mots?)?\]/gu;

/** How much of a page the model could not read — the triage signal for review. */
export function countIllegible(text: string): number {
  return text.match(ILLEGIBLE)?.length ?? 0;
}

/** Strips the ```json fence a model wraps JSON in when it is being helpful. */
function unfence(reply: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?\s*```\s*$/u.exec(reply);
  return (fenced?.[1] ?? reply).trim();
}

export function parseProseReply(reply: string): ProseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(unfence(reply));
  } catch {
    throw new Error(`reply is not JSON: ${reply.slice(0, 120)}`);
  }
  const obj = raw as { dateFrom?: unknown; paragraphs?: unknown };
  if (!Array.isArray(obj.paragraphs)) throw new Error('reply has no paragraphs array');
  const paragraphs = obj.paragraphs.map(String).map((p) => p.trim()).filter((p) => p.length > 0);

  let dateFrom: string | null = null;
  if (typeof obj.dateFrom === 'string' && obj.dateFrom.length > 0) {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(obj.dateFrom)) {
      throw new Error(`dateFrom is not ISO: ${obj.dateFrom}`);
    }
    dateFrom = obj.dateFrom;
  }
  return {
    dateFrom,
    paragraphs,
    illegible: paragraphs.reduce((n, p) => n + countIllegible(p), 0),
  };
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/prose.test.ts && npx tsc --noEmit`
Expected: 8 passed, no type errors.

- [ ] **Step 5: Commit**

```bash
git add packages/documents/src/prose.ts packages/documents/src/prose.test.ts
git commit -m "feat(documents): prose transcription with marked gaps

The prompt forbids guessing and requires an in-place marker instead, because a
guess that reads well is worse than a marked hole - nothing downstream can tell
it from a real reading, and on a document nobody can re-derive, a confident
invention is permanent. Markers are counted so a page can be triaged for review.

The prompt also warns that the image may be a spread of two leaves or rotated,
both of which these scans actually are, and that a French date heading must come
back as ISO."
```

---

### Task 9: Table transcription

**Files:**
- Create: `packages/documents/src/table.ts`
- Test: `packages/documents/src/table.test.ts`

**Interfaces:**
- Consumes: `parsePositionPair` from Task 5.
- Produces: `TABLE_PROMPT: string`, `parseTableReply(reply: string): TableRow[]`, `normaliseHeader(header: string): keyof TableRow | null`, `TableRow { date, time, position, heading, wind, baro, engine, remark }`

- [ ] **Step 1: Write the failing test**

`packages/documents/src/table.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { TABLE_PROMPT, normaliseHeader, parseTableReply } from './table.ts';

describe('TABLE_PROMPT', () => {
  it('asks for the header row, because column order changes between pages', () => {
    // Page 7 heads Date|Cap|Vent|Loc|Baro; page 24 heads Date|Vent|Cap|Baro|Loc.
    // A fixed column map would record a heading of 1016 without complaining.
    expect(TABLE_PROMPT.toLowerCase()).toContain('header');
    expect(TABLE_PROMPT).toContain('columns');
  });

  it('forbids carrying a blank cell down from the row above', () => {
    expect(TABLE_PROMPT.toLowerCase()).toContain('empty');
  });
});

describe('normaliseHeader', () => {
  it('maps the French headings the logbook uses', () => {
    expect(normaliseHeader('Date')).toBe('date');
    expect(normaliseHeader('Cap')).toBe('heading');
    expect(normaliseHeader('Vent')).toBe('wind');
    expect(normaliseHeader('Baro')).toBe('baro');
    expect(normaliseHeader('Moteur')).toBe('engine');
    expect(normaliseHeader('Position')).toBe('position');
    expect(normaliseHeader('Remarques')).toBe('remark');
  });

  it('is insensitive to case, accents and spacing', () => {
    expect(normaliseHeader('  REMARQUE ')).toBe('remark');
    expect(normaliseHeader('Moteur ')).toBe('engine');
  });

  it('returns null for a column it does not know, rather than mapping it wrongly', () => {
    // `Loc` is the log reading, a distance counter. Nothing consumes it, and
    // silently aliasing it onto another field would corrupt that field.
    expect(normaliseHeader('Loc')).toBeNull();
    expect(normaliseHeader('Quelque chose')).toBeNull();
  });
});

describe('parseTableReply', () => {
  it('reads rows keyed by header name, whatever the column order was', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Vent', 'Cap', 'Baro', 'Loc', 'Moteur', 'Position', 'Remarques'],
      rows: [
        { Date: '4/12/99 0:00', Vent: 'E 7', Cap: '273', Baro: '1016.1', Loc: '9245',
          Moteur: '2904.1', Position: '14.25N 41.55W', Remarques: 'Nuit belle et étoilée' },
      ],
    });
    expect(parseTableReply(reply)).toEqual([{
      date: '4/12/99 0:00', time: null, heading: '273', wind: 'E 7',
      baro: 1016.1, engine: 2904.1, position: '14.25N 41.55W',
      remark: 'Nuit belle et étoilée',
    }]);
  });

  it('survives the reversed order of the other page shape', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Cap', 'Vent', 'Loc', 'Baro', 'Moteur', 'Position', 'Remarques'],
      rows: [
        { Date: '11.8.98', Cap: '', Vent: 'SW E', Loc: '-', Baro: '1028',
          Moteur: '2616', Position: 'N Alcantara', Remarques: 'Sortie Alcantara' },
      ],
    });
    const rows = parseTableReply(reply);
    expect(rows[0]).toMatchObject({ wind: 'SW E', baro: 1028, position: 'N Alcantara' });
    expect(rows[0]?.heading).toBeNull();
  });

  it('leaves an empty cell empty rather than inheriting the row above', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Position', 'Remarques'],
      rows: [
        { Date: '4/12/99 0:00', Position: '14.25N 41.55W', Remarques: 'a' },
        { Date: '', Position: '14.28N 42.11W', Remarques: 'b' },
      ],
    });
    expect(parseTableReply(reply)[1]?.date).toBeNull();
  });

  it('drops a row with neither a date nor a position, which is a ruled blank', () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Position', 'Remarques'],
      rows: [{ Date: '', Position: '', Remarques: '' }],
    });
    expect(parseTableReply(reply)).toEqual([]);
  });

  it('throws when the reply has no columns array, rather than guessing an order', () => {
    expect(() => parseTableReply(JSON.stringify({ rows: [] }))).toThrow(/columns/u);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/table.test.ts`
Expected: FAIL — `Cannot find module './table.ts'`.

- [ ] **Step 3: Write the implementation**

`packages/documents/src/table.ts`:

```ts
export const TABLE_PROMPT = `You are reading the ruled navigation table on a page
of a French ship's logbook, kept aboard a sailing boat between 1998 and 2003.

The image may be a SPREAD: free notes above a spiral binding, the ruled table
below. Read only the table. The image may also be ROTATED.

Report the table's own header row in the "columns" array, in the order it
appears on THIS page. The column order changes from page to page, so do not
assume one — read the headings.

One object per ruled line, keyed by those exact headings. Rules:

1. Leave an empty cell as an empty string. NEVER carry a value down from the row
   above, even when the writer clearly meant it to continue.
2. Transcribe positions exactly as written, including the hemisphere letter:
   "14.43.9N 43.56W". Do not convert them.
3. Transcribe dates and times exactly as written: "4/12/99 0:00", "11.8.98".
4. Where you cannot read a cell, write [illisible]. Never guess a digit.

Reply with JSON and nothing else:

{"columns": ["Date", "Vent", "Cap", "Baro", "Loc", "Moteur", "Position", "Remarques"],
 "rows": [{"Date": "4/12/99 0:00", "Vent": "E 7", "...": "..."}]}`;

export interface TableRow {
  readonly date: string | null;
  readonly time: string | null;
  readonly heading: string | null;
  readonly wind: string | null;
  readonly baro: number | null;
  readonly engine: number | null;
  readonly position: string | null;
  readonly remark: string | null;
}

/** French headings to field names. `Loc` is the distance log; nothing reads it. */
const HEADERS: Record<string, keyof TableRow> = {
  date: 'date', heure: 'time', cap: 'heading', vent: 'wind',
  baro: 'baro', barometre: 'baro', moteur: 'engine',
  position: 'position', remarque: 'remark', remarques: 'remark',
};

export function normaliseHeader(header: string): keyof TableRow | null {
  const key = header
    .normalize('NFD')
    .replace(/[̀-ͯ]/gu, '')
    .toLowerCase()
    .trim();
  return HEADERS[key] ?? null;
}

function unfence(reply: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?\s*```\s*$/u.exec(reply);
  return (fenced?.[1] ?? reply).trim();
}

const num = (v: string | null): number | null => {
  if (v === null) return null;
  const n = Number(v.replace(/[^\d.-]/gu, ''));
  return Number.isFinite(n) ? n : null;
};

/**
 * Maps each row by its page's OWN header order.
 *
 * Page 7 heads the table `Date | Cap | Vent | Loc | Baro`; page 24 heads it
 * `Date | Vent | Cap | Baro | Loc`. Cap and Vent are swapped, and so are Baro
 * and Loc. A fixed column map would record a heading of 1016 and a barometer of
 * 273 without complaining, which is why the header travels with the reply.
 */
export function parseTableReply(reply: string): TableRow[] {
  let raw: unknown;
  try {
    raw = JSON.parse(unfence(reply));
  } catch {
    throw new Error(`reply is not JSON: ${reply.slice(0, 120)}`);
  }
  const obj = raw as { columns?: unknown; rows?: unknown };
  if (!Array.isArray(obj.columns)) throw new Error('reply has no columns array');
  if (!Array.isArray(obj.rows)) throw new Error('reply has no rows array');

  const mapping = new Map<string, keyof TableRow>();
  for (const c of obj.columns.map(String)) {
    const field = normaliseHeader(c);
    if (field !== null) mapping.set(c, field);
  }

  const out: TableRow[] = [];
  for (const r of obj.rows as Record<string, unknown>[]) {
    const cell = (field: keyof TableRow): string | null => {
      for (const [header, mapped] of mapping) {
        if (mapped !== field) continue;
        const v = r[header];
        if (typeof v !== 'string') continue;
        const t = v.trim();
        // An empty cell stays empty. Inheriting the row above is the one thing
        // the prompt forbids, and the parser must not undo that.
        if (t.length > 0 && t !== '-' && t !== '"') return t;
      }
      return null;
    };
    const row: TableRow = {
      date: cell('date'), time: cell('time'), heading: cell('heading'),
      wind: cell('wind'), baro: num(cell('baro')), engine: num(cell('engine')),
      position: cell('position'), remark: cell('remark'),
    };
    // A ruled blank carries nothing that could anchor it in time or space.
    if (row.date === null && row.position === null && row.remark === null) continue;
    out.push(row);
  }
  return out;
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/table.test.ts && npx tsc --noEmit`
Expected: 9 passed, no type errors.

- [ ] **Step 5: Commit**

```bash
git add packages/documents/src/table.ts packages/documents/src/table.test.ts
git commit -m "feat(documents): read the logbook table by its own header row

The column order changes between pages: page 7 heads Cap before Vent and Loc
before Baro, page 24 reverses both. A fixed column map would record a heading of
1016 and a barometer of 273 without complaining, so the header travels with the
reply and every row is keyed by it.

An empty cell stays empty. Carrying a value down from the row above is the one
thing the prompt forbids, and the parser does not undo it."
```

---

### Task 10: The logbook store and page spans

**Files:**
- Create: `packages/documents/src/logbook.ts`
- Test: `packages/documents/src/logbook.test.ts`
- Modify: `packages/documents/src/schema.ts` (add `log_entries`)

**Interfaces:**
- Consumes: `parsePositionPair` (Task 5), `TableRow` (Task 9), `openDocumentStore` (Task 2).
- Produces: `parseLogDate(raw, context?)`, `expandYear(raw)`, `pageYear(rows)`, `toLogEntry(row, pageId, seq, context?)`, `toLogEntries(rows, pageId): LogEntryRow[]`, `putLogEntry(db, row)`, `refreshPageSpan(db, pageId): void`, `DateContext`

- [ ] **Step 1: Add the table to the schema**

Append to `DOCUMENTS_SCHEMA` in `packages/documents/src/schema.ts`:

```sql
CREATE TABLE IF NOT EXISTS log_entries(
  id          TEXT PRIMARY KEY,
  pageId      TEXT NOT NULL REFERENCES pages(id),
  seq         INTEGER NOT NULL,
  date        TEXT NOT NULL,
  time        TEXT,
  latitude    REAL, longitude REAL,
  rawPosition TEXT,
  placeName   TEXT,
  heading     TEXT, wind TEXT, baro REAL, engineHours REAL,
  remark      TEXT,
  fixConfidence    TEXT NOT NULL,
  remarkConfidence TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS log_entries_page ON log_entries(pageId, seq);
CREATE INDEX IF NOT EXISTS log_entries_time ON log_entries(date, time);

-- One row per (page, mode) that was ATTEMPTED, whatever it yielded.
--
-- Resume cannot key on output alone. Some pages carry nothing for a given mode:
-- a spread of pasted tickets and photographs with no ruled table, or a table
-- page with no free prose. Those produce zero rows, and a resume that looks only
-- for zero rows would re-transcribe them on every future run, paying the API
-- each time and never converging.
CREATE TABLE IF NOT EXISTS page_passes(
  pageId    TEXT NOT NULL REFERENCES pages(id),
  mode      TEXT NOT NULL,          -- 'prose' | 'table'
  rows      INTEGER NOT NULL,       -- how many were stored; 0 is a valid answer
  illegible INTEGER NOT NULL,
  at        TEXT NOT NULL,
  PRIMARY KEY (pageId, mode)
);
```

- [ ] **Step 2: Write the failing test**

`packages/documents/src/logbook.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDocumentStore, putDocument, putPage } from './store.ts';
import {
  pageYear, parseLogDate, putLogEntry, refreshPageSpan, toLogEntries, toLogEntry,
} from './logbook.ts';
import type { TableRow } from './table.ts';

const EMPTY: TableRow = {
  date: null, time: null, heading: null, wind: null,
  baro: null, engine: null, position: null, remark: null,
};

const NO_CONTEXT = { lastDate: null, year: null };

describe('parseLogDate', () => {
  // Every literal here was read off a real logbook page. The Date column is not
  // one format; assuming it is empties the table.
  it('reads the separators the pages actually use', () => {
    expect(parseLogDate('11.8.98', NO_CONTEXT)).toEqual({ date: '1998-08-11', time: null });
    expect(parseLogDate('20-11-98', NO_CONTEXT)).toEqual({ date: '1998-11-20', time: null });
    expect(parseLogDate('3/2/00', NO_CONTEXT)).toEqual({ date: '2000-02-03', time: null });
    expect(parseLogDate('21/2/2000', NO_CONTEXT)).toEqual({ date: '2000-02-21', time: null });
  });

  it('reads a time written in the same cell, dotted or colonned or with an h', () => {
    expect(parseLogDate('4/12/99 0.00', NO_CONTEXT)).toEqual({ date: '1999-12-04', time: '00:00' });
    expect(parseLogDate('20-11-98 15h00', NO_CONTEXT)).toEqual({ date: '1998-11-20', time: '15:00' });
    expect(parseLogDate('3.3.2000 13:30', NO_CONTEXT)).toEqual({ date: '2000-03-03', time: '13:30' });
  });

  it('expands a written year into the voyage, which ran 1998-2002', () => {
    expect(parseLogDate('4/12/99', NO_CONTEXT)?.date).toBe('1999-12-04');
    expect(parseLogDate('4/12/02', NO_CONTEXT)?.date).toBe('2002-12-04');
    // Page 52 writes 2 June 2002 as `2-6-2`. A single digit is still a year.
    expect(parseLogDate('2-6-2', NO_CONTEXT)?.date).toBe('2002-06-02');
  });

  it('takes the year from the page when the cell gives only a day and a month', () => {
    // Page 24 writes `4/12` under a heading that establishes the year.
    expect(parseLogDate('4/12 0.00', { lastDate: null, year: 1999 }))
      .toEqual({ date: '1999-12-04', time: '00:00' });
    expect(parseLogDate('1/3 13.00', { lastDate: null, year: 2000 }))
      .toEqual({ date: '2000-03-01', time: '13:00' });
  });

  it('inherits the day above for a time-only cell', () => {
    // THE common case: the date is written once per day and every row below it
    // carries only a time. Page 24 has 26 fixes and 2 fully-dated cells.
    expect(parseLogDate('3.00', { lastDate: '1999-12-04', year: 1999 }))
      .toEqual({ date: '1999-12-04', time: '03:00' });
    expect(parseLogDate('16:00', { lastDate: '1999-12-04', year: 1999 }))
      .toEqual({ date: '1999-12-04', time: '16:00' });
    expect(parseLogDate('8h30', { lastDate: '2002-05-30', year: 2002 }))
      .toEqual({ date: '2002-05-30', time: '08:30' });
  });

  it('returns null only when nothing has been established yet', () => {
    expect(parseLogDate('17:02', NO_CONTEXT)).toBeNull();
    expect(parseLogDate('', NO_CONTEXT)).toBeNull();
  });

  it('rejects an impossible hour rather than storing it', () => {
    expect(parseLogDate('25:00', { lastDate: '1999-12-04', year: 1999 }))
      .toEqual({ date: '1999-12-04', time: null });
  });
});

describe('pageYear', () => {
  const row = (date: string | null): TableRow => ({ ...EMPTY, date });

  it('finds the year from the first fully-dated row', () => {
    expect(pageYear([row('4/12'), row('5/12/99'), row('6/12')])).toBe(1999);
  });

  it('returns null when no row on the page carries a year', () => {
    expect(pageYear([row('4/12'), row('3.00')])).toBeNull();
  });
});

describe('toLogEntries', () => {
  it('carries the date forward across a real page shape', () => {
    // Page 24 in miniature: one dated row, then bare times, then the next day.
    const rows: TableRow[] = [
      { ...EMPTY, date: '4/12/99 0.00', position: '14.25N 41.55W' },
      { ...EMPTY, date: '3.00', position: '14.28N 42.11W' },
      { ...EMPTY, date: '9.45', position: '14.33N 42.48.9W' },
      { ...EMPTY, date: '5/12 3.15', position: '14.54N 44.33W' },
      { ...EMPTY, date: '6:00', position: '14.57N 44.50W' },
    ];
    const entries = toLogEntries(rows, 'logbook/p024');
    expect(entries.map((e) => `${e.date} ${e.time}`)).toEqual([
      '1999-12-04 00:00', '1999-12-04 03:00', '1999-12-04 09:45',
      '1999-12-05 03:15', '1999-12-05 06:00',
    ]);
  });

  it('numbers entries by their row position, so a dropped row leaves no gap in meaning', () => {
    const rows: TableRow[] = [
      { ...EMPTY, date: '4/12/99 0.00', position: '14.25N 41.55W' },
      { ...EMPTY },
      { ...EMPTY, date: '3.00', position: '14.28N 42.11W' },
    ];
    const entries = toLogEntries(rows, 'logbook/p024');
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.seq)).toEqual([1, 3]);
  });

  it('drops leading rows that establish nothing, without poisoning what follows', () => {
    const rows: TableRow[] = [
      { ...EMPTY, date: '3.00', remark: 'avant toute date' },
      { ...EMPTY, date: '4/12/99 6.00', position: '14.25N 41.55W' },
      { ...EMPTY, date: '9.45', position: '14.28N 42.11W' },
    ];
    const entries = toLogEntries(rows, 'logbook/p024');
    expect(entries.map((e) => e.date)).toEqual(['1999-12-04', '1999-12-04']);
  });
});

describe('toLogEntry', () => {
  it('splits a coordinate cell into decimal degrees and keeps the original', () => {
    const row: TableRow = { ...EMPTY, date: '4/12/99 0:00', position: '14.25N 41.55W', remark: 'Nuit belle' };
    const entry = toLogEntry(row, 'logbook/p024', 1);
    expect(entry).toMatchObject({
      id: 'logbook/p024/001', date: '1999-12-04', time: '00:00',
      rawPosition: '14.25N 41.55W', placeName: null,
    });
    expect(entry?.latitude).toBeCloseTo(14 + 25 / 60, 6);
    expect(entry?.longitude).toBeCloseTo(-(41 + 55 / 60), 6);
  });

  it('files a place name as a place name, with no coordinates', () => {
    const row: TableRow = { ...EMPTY, date: '11.8.98', position: 'N Alcantara' };
    const entry = toLogEntry(row, 'logbook/p007', 1);
    expect(entry).toMatchObject({ placeName: 'N Alcantara', latitude: null, longitude: null });
  });

  it('marks a cell the model could not read as uncertain', () => {
    const row: TableRow = { ...EMPTY, date: '4/12/99', position: '[illisible]', remark: 'ok' };
    expect(toLogEntry(row, 'logbook/p024', 2)?.fixConfidence).toBe('uncertain');
  });

  it('rates the fix and the remark separately', () => {
    // The ruled columns are short and printed between rules; the remark is dense
    // cursive to the edge of the page. One figure covering both would either
    // understate the dates or overstate the prose.
    const row: TableRow = {
      ...EMPTY, date: '4/12/99 0:00', position: '14.25N 41.55W',
      remark: 'Nuit belle [illisible:2mots] étoilée',
    };
    const entry = toLogEntry(row, 'logbook/p024', 1);
    expect(entry?.fixConfidence).toBe('transcribed');
    expect(entry?.remarkConfidence).toBe('uncertain');
  });

  it('returns null for a row with no date at all', () => {
    expect(toLogEntry({ ...EMPTY, remark: 'x' }, 'logbook/p024', 1)).toBeNull();
  });
});

describe('refreshPageSpan', () => {
  it('fills the page span from its entries, first and last by time', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logbook-test-'));
    try {
      const db = openDocumentStore(path.join(dir, 'documents.db'));
      putDocument(db, {
        id: 'logbook', kind: 'handwritten', title: 'x', author: null,
        sourcePath: 'x.pdf', pageCount: 1, sha256: 'a',
      });
      putPage(db, {
        id: 'logbook/p024', documentId: 'logbook', ordinal: 24,
        imagePath: 'x.jpg', width: 792, height: 1304, rotation: 0,
      });
      for (const [seq, date, time, lat, lon] of [
        [1, '1999-12-04', '00:00', 14.4, -41.9],
        [2, '1999-12-06', '16:59', 15.4, -48.4],
      ] as const) {
        putLogEntry(db, {
          id: `logbook/p024/${String(seq).padStart(3, '0')}`, pageId: 'logbook/p024',
          seq, date, time, latitude: lat, longitude: lon, rawPosition: null,
          placeName: null, heading: null, wind: null, baro: null, engineHours: null,
          remark: null, fixConfidence: 'transcribed', remarkConfidence: 'transcribed',
        });
      }
      refreshPageSpan(db, 'logbook/p024');
      const row = db.prepare('SELECT startAt, endAt, startLat, endLon FROM pages WHERE id = ?')
        .get('logbook/p024') as Record<string, unknown>;
      expect(row['startAt']).toBe('1999-12-04T00:00');
      expect(row['endAt']).toBe('1999-12-06T16:59');
      expect(row['startLat']).toBeCloseTo(14.4, 6);
      expect(row['endLon']).toBeCloseTo(-48.4, 6);
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run src/logbook.test.ts`
Expected: FAIL — `Cannot find module './logbook.ts'`.

- [ ] **Step 4: Write the implementation**

`packages/documents/src/logbook.ts`:

```ts
import type Database from 'better-sqlite3';
import { parsePositionPair } from './position.ts';
import type { TableRow } from './table.ts';

export interface LogEntryRow {
  readonly id: string;
  readonly pageId: string;
  readonly seq: number;
  readonly date: string;
  readonly time: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly rawPosition: string | null;
  readonly placeName: string | null;
  readonly heading: string | null;
  readonly wind: string | null;
  readonly baro: number | null;
  readonly engineHours: number | null;
  readonly remark: string | null;
  readonly fixConfidence: 'transcribed' | 'reviewed' | 'uncertain';
  readonly remarkConfidence: 'transcribed' | 'reviewed' | 'uncertain';
}

/**
 * The Date column, as it is actually written — which is not one format.
 *
 * Observed by reading real pages, 2026-08-25:
 *
 *   p007  11.8.98 · 20-11-98 · 10-1-99          day, month, two-digit year
 *   p030  3/2/00 · 21/2/2000 · 23.2.00          any of . / - as separator, 2 or 4 digit year
 *   p024  4/12 0.00 · then 3.00 · 9.45 · 6:00   day/month with NO year, then TIME ONLY
 *   p052  8h00 · 18h30                          time only; the date sits in another column
 *
 * Two things follow, and getting either wrong empties the table.
 *
 * **The year is often absent.** A cell reading `4/12` is the 4th of December of
 * whatever year that page is in. The year comes from a fully-dated row elsewhere
 * on the same page.
 *
 * **The date is written once per day.** Every row after it carries only a time
 * and inherits the day above. This is the opposite of the transcription rule,
 * and deliberately so: the MODEL must never fill a blank cell, because it cannot
 * know what belongs there; the PARSER carries the last seen date forward,
 * because on paper that is what the blank means. One is a guess, the other is
 * the convention of the document.
 */
const FULL_DATE = /^\s*(\d{1,2})[./-](\d{1,2})[./-](\d{1,4})/u;
const DAY_MONTH = /^\s*(\d{1,2})[./-](\d{1,2})(?![./-]?\d)/u;
const TIME = /(?:^|\s)(\d{1,2})[h:.](\d{2})\s*$/u;

/**
 * Expands a written year into the voyage, which ran 1998 to 2002.
 *
 * `98` and `99` are 1900s; `00`, `01`, `02` are 2000s. Single digits appear too
 * — page 52 writes `2-6-2` for 2 June 2002 — so a bare `2` is 2002, not 2002 BC
 * and not 1902.
 */
export function expandYear(raw: string): number {
  const n = Number(raw);
  if (raw.length === 4) return n;
  return n >= 90 ? 1900 + n : 2000 + n;
}

/** A time cell: `0.00`, `3.15`, `16:00`, `8h00`. */
function parseTime(raw: string): string | null {
  const m = TIME.exec(raw.trim());
  if (m === null) return null;
  const h = Number(m[1]);
  if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${m[2] as string}`;
}

export interface DateContext {
  /** The last full date resolved on this page, ISO. Carried into bare-time rows. */
  readonly lastDate: string | null;
  /** The year to use when a cell gives only a day and a month. */
  readonly year: number | null;
}

/**
 * Reads one Date cell against what the page has already established.
 *
 * Returns null only when the cell yields neither a date nor a time AND no date
 * has been established — that is a genuinely empty row, not an inherited one.
 */
export function parseLogDate(
  raw: string,
  context: DateContext = { lastDate: null, year: null },
): { date: string; time: string | null } | null {
  const text = raw.trim();
  const time = parseTime(text);

  const full = FULL_DATE.exec(text);
  if (full !== null) {
    const year = expandYear(full[3] as string);
    const date = `${year}-${String(Number(full[2])).padStart(2, '0')}-${String(Number(full[1])).padStart(2, '0')}`;
    return { date, time };
  }

  const dayMonth = DAY_MONTH.exec(text);
  if (dayMonth !== null && context.year !== null) {
    const date = `${context.year}-${String(Number(dayMonth[2])).padStart(2, '0')}-${String(Number(dayMonth[1])).padStart(2, '0')}`;
    return { date, time };
  }

  // Nothing but a time, or a day/month with no year to place it in: inherit.
  if (context.lastDate !== null) return { date: context.lastDate, time };
  return null;
}

/**
 * The year this page is in, from any fully-dated row on it.
 *
 * A page covers days, occasionally weeks — never two years in practice, and if
 * it ever did, the fully-dated row nearest each bare `4/12` would be the honest
 * source. Taking the first is enough and is what the pages show.
 */
export function pageYear(rows: readonly TableRow[]): number | null {
  for (const row of rows) {
    if (row.date === null) continue;
    const full = FULL_DATE.exec(row.date.trim());
    if (full !== null) return expandYear(full[3] as string);
  }
  return null;
}

const ILLEGIBLE = /\[illisible/u;

function rate(...cells: (string | null)[]): 'transcribed' | 'uncertain' {
  return cells.some((c) => c !== null && ILLEGIBLE.test(c)) ? 'uncertain' : 'transcribed';
}

/**
 * One ruled line becomes one entry, or nothing.
 *
 * Confidence is rated twice. The ruled columns are short and isolated between
 * rules; the remark is dense cursive running to the edge of the page. They will
 * not be read equally well, and a single figure would either understate the
 * dates the dating depends on or overstate the prose beside them.
 */
export function toLogEntry(
  row: TableRow,
  pageId: string,
  seq: number,
  context: DateContext = { lastDate: null, year: null },
): LogEntryRow | null {
  // The time may live in the Date cell (`4/12 0.00`) or in its own column
  // (`8h00`, page 52). Try the Date cell first, fall back to the time column.
  const parsed = parseLogDate(row.date ?? row.time ?? '', context);
  if (parsed === null) return null;

  const position = row.position === null ? null : parsePositionPair(row.position);
  const isCoordinate = position !== null;
  return {
    id: `${pageId}/${String(seq).padStart(3, '0')}`,
    pageId,
    seq,
    date: parsed.date,
    time: parsed.time ?? (row.time === null ? null : parseTime(row.time)),
    latitude: position?.lat ?? null,
    longitude: position?.lon ?? null,
    rawPosition: isCoordinate ? row.position : null,
    placeName: isCoordinate ? null : row.position,
    heading: row.heading,
    wind: row.wind,
    baro: row.baro,
    engineHours: row.engine,
    remark: row.remark,
    fixConfidence: rate(row.date, row.position),
    remarkConfidence: rate(row.remark),
  };
}

/**
 * One page's rows, in order, carrying the date forward.
 *
 * This is the entry point Task 11 uses. A single-row `toLogEntry` cannot do the
 * job: on a real page the date is written once and every row below it holds only
 * a time, so a row-at-a-time parser drops most of the logbook. Page 24 has 26
 * fixes and 2 fully-dated cells.
 */
export function toLogEntries(rows: readonly TableRow[], pageId: string): LogEntryRow[] {
  const year = pageYear(rows);
  const out: LogEntryRow[] = [];
  let lastDate: string | null = null;
  rows.forEach((row, i) => {
    const entry = toLogEntry(row, pageId, i + 1, { lastDate, year });
    if (entry === null) return;
    lastDate = entry.date;
    out.push(entry);
  });
  return out;
}

export function putLogEntry(db: Database.Database, row: LogEntryRow): void {
  db.prepare(
    `INSERT INTO log_entries(
       id, pageId, seq, date, time, latitude, longitude, rawPosition, placeName,
       heading, wind, baro, engineHours, remark, fixConfidence, remarkConfidence)
     VALUES (@id, @pageId, @seq, @date, @time, @latitude, @longitude, @rawPosition,
             @placeName, @heading, @wind, @baro, @engineHours, @remark,
             @fixConfidence, @remarkConfidence)
     ON CONFLICT(id) DO UPDATE SET
       seq = excluded.seq, date = excluded.date, time = excluded.time,
       latitude = excluded.latitude, longitude = excluded.longitude,
       rawPosition = excluded.rawPosition, placeName = excluded.placeName,
       heading = excluded.heading, wind = excluded.wind, baro = excluded.baro,
       engineHours = excluded.engineHours, remark = excluded.remark,
       fixConfidence = excluded.fixConfidence, remarkConfidence = excluded.remarkConfidence`,
  ).run(row);
}

/**
 * Denormalises a page's time and position span from its entries.
 *
 * "Which pages cover the arrival at Madeira" is the question a person asks when
 * building a project, and it should be one indexed range scan rather than an
 * aggregate over log_entries every time.
 */
export function refreshPageSpan(db: Database.Database, pageId: string): void {
  const rows = db.prepare(
    `SELECT date, time, latitude, longitude FROM log_entries
      WHERE pageId = ? ORDER BY date, coalesce(time, '00:00'), seq`,
  ).all(pageId) as { date: string; time: string | null; latitude: number | null; longitude: number | null }[];
  // A page whose entries have all gone — a re-transcription that read the page
  // as blank, or a correction that emptied it — must lose its span too. Leaving
  // the old values would keep the page answering "which pages cover the arrival
  // at Madeira" with fixes that are no longer on it, which is the same stale
  // span the delete-then-rewrite exists to prevent, at the limit case of zero.
  if (rows.length === 0) {
    db.prepare(
      `UPDATE pages SET startAt = NULL, endAt = NULL, startLat = NULL, startLon = NULL,
        endLat = NULL, endLon = NULL WHERE id = ?`,
    ).run(pageId);
    return;
  }

  const stamp = (r: { date: string; time: string | null }): string =>
    r.time === null ? r.date : `${r.date}T${r.time}`;
  const located = rows.filter((r) => r.latitude !== null && r.longitude !== null);
  const first = rows[0] as (typeof rows)[number];
  const last = rows[rows.length - 1] as (typeof rows)[number];

  db.prepare(
    `UPDATE pages SET startAt = ?, endAt = ?, startLat = ?, startLon = ?, endLat = ?, endLon = ?
      WHERE id = ?`,
  ).run(
    stamp(first), stamp(last),
    located[0]?.latitude ?? null, located[0]?.longitude ?? null,
    located[located.length - 1]?.latitude ?? null, located[located.length - 1]?.longitude ?? null,
    pageId,
  );
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/logbook.test.ts && npx tsc --noEmit`
Expected: 10 passed, no type errors.

- [ ] **Step 6: Commit**

```bash
git add packages/documents
git commit -m "feat(documents): log entries and the derived page span

Confidence is rated twice per row. The ruled columns are short and isolated
between rules; the remark is dense cursive running to the edge of the page. A
single figure would either understate the dates the dating depends on or
overstate the prose beside them.

A Position cell holding a place name is filed as placeName with no coordinates,
which is what the column holds before the August 1999 departure. Two-digit years
expand into the voyage: 99 is 1999, 02 is 2002."
```

---

### Task 11: The transcription pass

**What the pass costs, measured against the real store (2026-08-26).** 155 page
images (logbook 52 at ~1.25 MP, `ma vie` 103 at ~1.03 MP), each sent twice —
once as `transcribe` (prose), once as `parse-log` (table), because
`pendingPages` filters by mode and not by document. At `claude-opus-5`
($5 / $25 per MTok) an image costs about pixels/750 tokens, so ~1.4 k in per
page plus a ~1 k prose or ~1.6 k table prompt, and output is the transcription
plus adaptive thinking, which is on by default and billed as output. That puts a
call between $0.05 and $0.08 and **the whole pass around $20**, worst case $35.

`parse-log` over the 103 `ma vie` pages is ~$8 of that and can only return zero
rows — the ruled table is in the logbook alone. Passing `--page` or narrowing
`pendingPages` to `documentId = 'logbook'` for the table mode saves it.

**Files:**
- Create: `packages/documents/src/transcribe.ts`
- Test: `packages/documents/src/transcribe.test.ts`
- Modify: `packages/documents/src/cli.ts` (add `transcribe` and `parse-log`)

**Interfaces:**
- Consumes: everything from Tasks 2, 5, 7, 8, 9, 10.
- Produces: `pendingPages(db, mode, force?): PendingPage[]`, `recordPass(db, pageId, mode, rows, illegible): void`, `transcribeOne(db, page, opts): Promise<PageOutcome>`

- [ ] **Step 1: Write the failing test**

`packages/documents/src/transcribe.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDocumentStore, putDocument, putPage, putPassage } from './store.ts';
import { pendingPages, recordPass, transcribeOne } from './transcribe.ts';
import type { VisionClient } from './vision.ts';

let dir: string;
let db: ReturnType<typeof openDocumentStore>;
let imagesRoot: string;

const seedPage = (id: string, ordinal: number): void => {
  const rel = `d/${id.split('/')[1] as string}.jpg`;
  fs.mkdirSync(path.join(imagesRoot, 'd'), { recursive: true });
  fs.writeFileSync(path.join(imagesRoot, rel), Buffer.from([0xff, 0xd8, 0xff]));
  putPage(db, { id, documentId: 'logbook', ordinal, imagePath: rel, width: 792, height: 1304, rotation: 0 });
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcribe-test-'));
  imagesRoot = path.join(dir, 'pages');
  db = openDocumentStore(path.join(dir, 'documents.db'));
  putDocument(db, {
    id: 'logbook', kind: 'handwritten', title: 'x', author: null,
    sourcePath: 'x.pdf', pageCount: 2, sha256: 'a',
  });
  seedPage('logbook/p001', 1);
  seedPage('logbook/p002', 2);
});
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const client = (reply: string): VisionClient => ({ send: async () => reply });

describe('pendingPages', () => {
  it('lists every page before anything is transcribed', () => {
    expect(pendingPages(db, 'prose').map((p) => p.id)).toEqual(['logbook/p001', 'logbook/p002']);
  });

  it('skips a page already attempted, so a killed run resumes', () => {
    recordPass(db, 'logbook/p001', 'prose', 3, 0);
    expect(pendingPages(db, 'prose').map((p) => p.id)).toEqual(['logbook/p002']);
  });

  it('does not re-offer a page that legitimately yielded nothing', () => {
    // Some pages carry nothing for a mode: a spread of pasted tickets and
    // photographs has no ruled table. Keying resume on rows rather than on the
    // attempt would re-transcribe those on every run, paying the API each time
    // and never converging.
    recordPass(db, 'logbook/p001', 'prose', 0, 0);
    expect(pendingPages(db, 'prose').map((p) => p.id)).toEqual(['logbook/p002']);
  });

  it('tracks the two modes separately', () => {
    // A table page usually has no free prose and vice versa, so attempting one
    // mode must not mark the other done.
    recordPass(db, 'logbook/p001', 'table', 25, 0);
    expect(pendingPages(db, 'prose').map((p) => p.id)).toEqual(['logbook/p001', 'logbook/p002']);
    expect(pendingPages(db, 'table').map((p) => p.id)).toEqual(['logbook/p002']);
  });

  it('re-lists everything when forced', () => {
    recordPass(db, 'logbook/p001', 'prose', 3, 0);
    expect(pendingPages(db, 'prose', true)).toHaveLength(2);
  });
});

describe('transcribeOne', () => {
  it('stores one passage per paragraph, with the page date', async () => {
    const reply = JSON.stringify({
      dateFrom: '1999-08-04',
      paragraphs: ['Nicolas a ramené la voiture', 'Déjeuner au Port'],
    });
    const outcome = await transcribeOne(db, pendingPages(db, 'prose')[0]!, {
      mode: 'prose', client: client(reply), imagesRoot,
    });
    expect(outcome).toMatchObject({ pageId: 'logbook/p001', stored: 2, illegible: 0 });
    const rows = db.prepare('SELECT text, dateFrom FROM passages ORDER BY ordinal').all();
    expect(rows).toEqual([
      { text: 'Nicolas a ramené la voiture', dateFrom: '1999-08-04' },
      { text: 'Déjeuner au Port', dateFrom: '1999-08-04' },
    ]);
  });

  it('marks a page carrying illegible spans as uncertain', async () => {
    const reply = JSON.stringify({ dateFrom: null, paragraphs: ['Départ [illisible:2mots] Cascais'] });
    const outcome = await transcribeOne(db, pendingPages(db, 'prose')[0]!, {
      mode: 'prose', client: client(reply), imagesRoot,
    });
    expect(outcome.illegible).toBe(1);
    const row = db.prepare('SELECT confidence FROM passages').get();
    expect(row).toEqual({ confidence: 'uncertain' });
  });

  it('records a failure and moves on rather than aborting the run', async () => {
    const failing: VisionClient = { send: async () => { throw new Error('overloaded'); } };
    const outcome = await transcribeOne(db, pendingPages(db, 'prose')[0]!, {
      mode: 'prose', client: failing, imagesRoot,
    });
    expect(outcome).toMatchObject({ pageId: 'logbook/p001', stored: 0 });
    expect(outcome.error).toMatch(/overloaded/u);
    // A FAILED call records no pass, so pendingPages still offers it and a
    // re-run retries it — unlike a page that succeeded with nothing to say.
    expect(pendingPages(db, 'prose').map((p) => p.id)).toContain('logbook/p001');
    const passes = db.prepare('SELECT COUNT(*) n FROM page_passes').get() as { n: number };
    expect(passes.n).toBe(0);
  });

  it('stores log entries and refreshes the page span in table mode', async () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Position', 'Remarques'],
      rows: [
        { Date: '4/12/99 0:00', Position: '14.25N 41.55W', Remarques: 'Nuit belle' },
        { Date: '4/12/99 3:00', Position: '14.28N 42.11W', Remarques: 'grain' },
      ],
    });
    const outcome = await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table', client: client(reply), imagesRoot,
    });
    expect(outcome.stored).toBe(2);
    const page = db.prepare('SELECT startAt, endAt FROM pages WHERE id = ?').get('logbook/p001');
    expect(page).toEqual({ startAt: '1999-12-04T00:00', endAt: '1999-12-04T03:00' });
  });

  it('reports a fix no boat could have sailed to, without discarding it', async () => {
    // A flag asks. The row is still stored, because the check cannot know
    // whether the position, the time or a missing neighbour is at fault.
    const reply = JSON.stringify({
      columns: ['Date', 'Position'],
      rows: [
        { Date: '4/12/99 0:00', Position: '14.25N 41.55W' },
        { Date: '4/12/99 1:00', Position: '14.30N 44.00W' },
      ],
    });
    const outcome = await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table', client: client(reply), imagesRoot,
    });
    expect(outcome.stored).toBe(2);
    expect(outcome.flags).toHaveLength(1);
    expect(outcome.flags[0]?.knots).toBeGreaterThan(15);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/transcribe.test.ts`
Expected: FAIL — `Cannot find module './transcribe.ts'`.

- [ ] **Step 3: Write the implementation**

`packages/documents/src/transcribe.ts`:

```ts
import path from 'node:path';
import type Database from 'better-sqlite3';
import { checkRun, type Flag } from './plausibility.ts';
import { putLogEntry, refreshPageSpan, toLogEntries } from './logbook.ts';
import { PROSE_PROMPT, parseProseReply } from './prose.ts';
import { putPassage } from './store.ts';
import { TABLE_PROMPT, parseTableReply } from './table.ts';
import { transcribePage, type VisionClient } from './vision.ts';

export type Mode = 'prose' | 'table';

export interface PendingPage {
  readonly id: string;
  readonly documentId: string;
  readonly imagePath: string;
}

export interface PageOutcome {
  readonly pageId: string;
  readonly stored: number;
  readonly illegible: number;
  readonly flags: readonly Flag[];
  readonly error?: string;
}

export interface TranscribeOptions {
  readonly mode: Mode;
  readonly imagesRoot: string;
  readonly client?: VisionClient;
  readonly model?: string;
}

/**
 * Pages not yet ATTEMPTED in this mode.
 *
 * Keyed on the attempt, not on its output. Some pages carry nothing for a given
 * mode — a spread of pasted tickets and photographs with no ruled table, or a
 * table page with no free prose — and those legitimately store zero rows. A
 * resume that looked for zero rows would re-transcribe them on every run,
 * paying the API each time and never converging.
 *
 * A page whose call FAILED records no pass, so it does come back next run.
 */
export function pendingPages(db: Database.Database, mode: Mode, force = false): PendingPage[] {
  const sql = force
    ? 'SELECT id, documentId, imagePath FROM pages ORDER BY documentId, ordinal'
    : `SELECT p.id, p.documentId, p.imagePath FROM pages p
        WHERE NOT EXISTS (
          SELECT 1 FROM page_passes pp WHERE pp.pageId = p.id AND pp.mode = @mode)
        ORDER BY p.documentId, p.ordinal`;
  return db.prepare(sql).all(force ? {} : { mode }) as PendingPage[];
}

/** Records that a page was attempted in this mode, whatever it yielded. */
export function recordPass(
  db: Database.Database,
  pageId: string,
  mode: Mode,
  rows: number,
  illegible: number,
): void {
  db.prepare(
    `INSERT INTO page_passes(pageId, mode, rows, illegible, at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(pageId, mode) DO UPDATE SET
       rows = excluded.rows, illegible = excluded.illegible, at = excluded.at`,
  ).run(pageId, mode, rows, illegible);
}

export async function transcribeOne(
  db: Database.Database,
  page: PendingPage,
  opts: TranscribeOptions,
): Promise<PageOutcome> {
  const imagePath = path.join(opts.imagesRoot, page.imagePath);
  const prompt = opts.mode === 'prose' ? PROSE_PROMPT : TABLE_PROMPT;

  let reply: string;
  try {
    reply = await transcribePage(imagePath, prompt, {
      ...(opts.client === undefined ? {} : { client: opts.client }), ...(opts.model === undefined ? {} : { model: opts.model }),
    });
  } catch (error) {
    // One page failing must not end the pass. Nothing was stored, so the page
    // stays pending and the next run retries it.
    return { pageId: page.id, stored: 0, illegible: 0, flags: [], error: String(error) };
  }

  try {
    return opts.mode === 'prose'
      ? storeProse(db, page, reply)
      : storeTable(db, page, reply);
  } catch (error) {
    return { pageId: page.id, stored: 0, illegible: 0, flags: [], error: String(error) };
  }
}

function storeProse(db: Database.Database, page: PendingPage, reply: string): PageOutcome {
  const result = parseProseReply(reply);
  const run = db.transaction(() => {
    // Clear this page's passages first. Ids are `<pageId>/<n>`, so an upsert
    // alone would leave orphans behind whenever a re-transcription returns fewer
    // paragraphs than the run before it — the same defect the HTML ingest hit,
    // where a shrinking document left five stale rows including the very
    // boilerplate the fix was meant to remove.
    db.prepare('DELETE FROM passages WHERE pageId = ?').run(page.id);
    result.paragraphs.forEach((text, i) => {
      putPassage(db, {
        id: `${page.id}/${String(i + 1).padStart(3, '0')}`,
        documentId: page.documentId,
        pageId: page.id,
        ordinal: i + 1,
        text,
        dateFrom: result.dateFrom,
        confidence: /\[illisible/u.test(text) ? 'uncertain' : 'transcribed',
      });
    });
  });
  run();
  recordPass(db, page.id, 'prose', result.paragraphs.length, result.illegible);
  return { pageId: page.id, stored: result.paragraphs.length, illegible: result.illegible, flags: [] };
}

function storeTable(db: Database.Database, page: PendingPage, reply: string): PageOutcome {
  const rows = parseTableReply(reply);
  // toLogEntries, not a row-by-row map: the date is written once per day and
  // every row below it carries only a time, so it must be carried forward across
  // the page. Page 24 has 26 fixes and 2 fully-dated cells.
  const entries = toLogEntries(rows, page.id);

  const run = db.transaction(() => {
    // Same reason as the prose path: ids are `<pageId>/<seq>`, so a re-run that
    // reads fewer rows would leave the tail behind — and refreshPageSpan would
    // then compute this page's span from fixes that are no longer on it.
    db.prepare('DELETE FROM log_entries WHERE pageId = ?').run(page.id);
    for (const e of entries) putLogEntry(db, e);
    refreshPageSpan(db, page.id);
  });
  run();

  // The flag reports; it does not discard. The check cannot know whether the
  // position, the time, or a row the model skipped is at fault.
  const flags = checkRun(entries.map((e) => ({
    id: e.id,
    at: e.time === null ? `${e.date}T12:00:00Z` : `${e.date}T${e.time}:00Z`,
    lat: e.latitude,
    lon: e.longitude,
  })));

  const illegible = entries.filter(
    (e) => e.fixConfidence === 'uncertain' || e.remarkConfidence === 'uncertain',
  ).length;
  recordPass(db, page.id, 'table', entries.length, illegible);
  return { pageId: page.id, stored: entries.length, illegible, flags };
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/transcribe.test.ts && npx tsc --noEmit`
Expected: 10 passed, no type errors.

- [ ] **Step 5: Wire the CLI**

Add to `packages/documents/src/cli.ts`:

```ts
import { pendingPages, transcribeOne, type Mode } from './transcribe.ts';

async function runTranscribe(mode: Mode): Promise<void> {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  const imagesRoot = paths.pageImages(config);
  const force = process.argv.includes('--force');
  const only = process.argv.indexOf('--page');
  // The two page types are not equally hard. Ghislaine's diary is a regular hand
  // on squared paper; the logbook's ruled table is where a misread digit becomes
  // a wrong position. `--model` lets a run spend accuracy where it is needed
  // rather than uniformly.
  const modelFlag = process.argv.indexOf('--model');
  const model = modelFlag === -1 ? undefined : process.argv[modelFlag + 1];
  try {
    let pages = pendingPages(db, mode, force);
    if (only !== -1) {
      const wanted = process.argv[only + 1];
      pages = pages.filter((p) => p.id.endsWith(`p${String(wanted).padStart(3, '0')}`));
    }
    process.stdout.write(`${pages.length} pages to ${mode}${model === undefined ? '' : ` with ${model}`}\n`);

    let stored = 0, failed = 0;
    const allFlags: string[] = [];
    for (const page of pages) {
      const out = await transcribeOne(db, page, {
        mode, imagesRoot, ...(model === undefined ? {} : { model }),
      });
      stored += out.stored;
      if (out.error !== undefined) {
        failed += 1;
        process.stdout.write(`  ${page.id}: FAILED ${out.error}\n`);
        continue;
      }
      const gaps = out.illegible > 0 ? `, ${out.illegible} illegible` : '';
      process.stdout.write(`  ${page.id}: ${out.stored} stored${gaps}\n`);
      for (const f of out.flags) {
        allFlags.push(`${f.fromId} -> ${f.toId}: ${f.km.toFixed(0)} km in ${f.hours.toFixed(1)} h = ${f.knots.toFixed(1)} kn`);
      }
    }
    process.stdout.write(`\n${stored} rows stored, ${failed} pages failed\n`);
    if (allFlags.length > 0) {
      // These need a person: the same signal comes from a misread digit, a
      // skipped row and a misread time, and only a reader of the page can tell.
      process.stdout.write(`\n${allFlags.length} fixes need checking against the page:\n`);
      for (const f of allFlags) process.stdout.write(`  ${f}\n`);
    }
    if (failed > 0) process.exitCode = 1;
  } finally {
    db.close();
  }
}
```

Extend the dispatch:

```ts
if (command === 'extract-pages') extractPages();
else if (command === 'ingest-web') ingestWeb();
else if (command === 'transcribe') await runTranscribe('prose');
else if (command === 'parse-log') await runTranscribe('table');
else {
  process.stderr.write('usage: cli.ts extract-pages | ingest-web | transcribe | parse-log\n');
  process.exitCode = 1;
}
```

- [ ] **Step 6: Run it on one real page, then the rest**

Start with a single page to check the prompt before spending the whole corpus:

```bash
# The key lives in ~/.zshrc, which zsh reads only for INTERACTIVE shells, so a
# scripted run must source it explicitly.
source ~/.zshrc >/dev/null 2>&1
cd packages/documents
npm run parse-log -- --page 24
```

Expected: about 25 rows stored from page 24, and no more than one or two flags.
Compare a handful against the image at `docs/pages/journal-de-bord/p024.jpg`.
If the columns came back wrong, fix `TABLE_PROMPT` before going further.

Then the rest:

```bash
# Accuracy where it is needed: the ruled table carries the positions the whole
# dating pass rests on, the prose does not.
npm run parse-log -- --model claude-opus-5
npm run transcribe -- --model claude-sonnet-5
```

- [ ] **Step 7: Commit**

```bash
git add packages/documents
git commit -m "feat(documents): the transcription pass

Resume is per page, which is all 150 pages need. A page that failed stored
nothing, so it stays pending and the next run retries it; one failure never ends
the pass.

A plausibility flag is reported, never acted on. The row is still stored, because
the check cannot know whether the position, the time or a row the model skipped
is at fault - it prints the pair and the arithmetic and leaves it to a reader of
the page."
```

---

### Task 12: Annotations

**Files:**
- Create: `packages/dating/package.json`, `tsconfig.json`, `vitest.config.ts`
- Create: `packages/dating/src/annotations.ts`
- Test: `packages/dating/src/annotations.test.ts`
- Create: `data/annotations/.gitkeep`

**Interfaces:**
- Consumes: nothing.
- Produces: `readAnnotations(dir: string): Annotation[]`, `appendAnnotation(dir, a): void`, `applyAnnotations(db, annotations): ApplyReport`, types `Annotation`, `AnnotationKind`

- [ ] **Step 1: Create the package**

```bash
mkdir -p packages/dating/src data/annotations
touch data/annotations/.gitkeep
cd packages/dating
cp ../documents/tsconfig.json ../documents/vitest.config.ts .
```

`packages/dating/package.json`:

```json
{
  "name": "@adobe-mcp/dating",
  "private": true,
  "type": "module",
  "scripts": {
    "propose-dates": "tsx src/cli.ts propose-dates",
    "apply-annotations": "tsx src/cli.ts apply-annotations",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "dependencies": { "better-sqlite3": "^11.5.0" },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.11",
    "@types/node": "^22.9.0",
    "tsx": "^4.19.2",
    "typescript": "^5.6.3",
    "vitest": "^3.2.7"
  }
}
```

Then `npm install`.

- [ ] **Step 2: Write the failing test**

`packages/dating/src/annotations.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendAnnotation, readAnnotations, type Annotation } from './annotations.ts';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ann-test-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const correction: Annotation = {
  id: 'ann_0001', at: '2026-08-25T14:02:11Z', kind: 'correction',
  target: { type: 'log_entry', id: 'logbook/p024/001' },
  field: 'rawPosition', value: '14.25N 41.55W', was: '14.2SN 41.55W',
  note: 'S majuscule lu pour un 5',
};

describe('readAnnotations', () => {
  it('reads every jsonl file in the directory, in filename order', () => {
    fs.writeFileSync(path.join(dir, 'b.jsonl'), `${JSON.stringify({ ...correction, id: 'ann_0002' })}\n`);
    fs.writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify(correction)}\n`);
    expect(readAnnotations(dir).map((a) => a.id)).toEqual(['ann_0001', 'ann_0002']);
  });

  it('ignores blank lines, which a hand-edited file will grow', () => {
    fs.writeFileSync(path.join(dir, 'a.jsonl'), `\n${JSON.stringify(correction)}\n\n`);
    expect(readAnnotations(dir)).toHaveLength(1);
  });

  it('returns nothing when the directory does not exist yet', () => {
    expect(readAnnotations(path.join(dir, 'nope'))).toEqual([]);
  });

  it('names the file and line of a malformed entry rather than skipping it', () => {
    // This directory is the only irreplaceable data in the system. A line that
    // will not parse is a person's lost work, not noise to drop quietly.
    fs.writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify(correction)}\n{oops\n`);
    expect(() => readAnnotations(dir)).toThrow(/a\.jsonl:2/u);
  });

  it('rejects an unknown kind, so a typo cannot become a silent no-op', () => {
    fs.writeFileSync(path.join(dir, 'a.jsonl'), JSON.stringify({ ...correction, kind: 'corection' }));
    expect(() => readAnnotations(dir)).toThrow(/corection/u);
  });
});

describe('appendAnnotation', () => {
  it('appends without rewriting what is already there', () => {
    appendAnnotation(dir, correction);
    appendAnnotation(dir, { ...correction, id: 'ann_0002' });
    const lines = fs.readFileSync(path.join(dir, 'annotations.jsonl'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] as string).id).toBe('ann_0001');
  });

  it('refuses to reuse an id', () => {
    appendAnnotation(dir, correction);
    expect(() => appendAnnotation(dir, correction)).toThrow(/ann_0001/u);
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `cd packages/dating && npx vitest run src/annotations.test.ts`
Expected: FAIL — `Cannot find module './annotations.ts'`.

- [ ] **Step 4: Write the implementation**

`packages/dating/src/annotations.ts`:

```ts
import fs from 'node:fs';
import path from 'node:path';

/**
 * Four kinds, deliberately distinct because they mean different things.
 *
 * `correction` replaces a transcribed value. `addition` creates a fact written
 * nowhere. `arbitration` records which of two disagreeing sources wins.
 * `dating` asserts a date or place by hand. All four outrank machine output and
 * are never overwritten by a re-run.
 */
export type AnnotationKind = 'correction' | 'addition' | 'arbitration' | 'dating';

const KINDS: readonly AnnotationKind[] = ['correction', 'addition', 'arbitration', 'dating'];

export type TargetType = 'passage' | 'log_entry' | 'photo' | 'page';

export interface Annotation {
  readonly id: string;
  readonly at: string;
  readonly kind: AnnotationKind;
  readonly target: { readonly type: TargetType; readonly id: string | number };
  readonly field?: string;
  readonly value: unknown;
  readonly was?: unknown;
  readonly note?: string;
}

const FILE = 'annotations.jsonl';

/**
 * Reads every `.jsonl` in the directory.
 *
 * A malformed line THROWS, naming its file and line number. This directory is
 * the only irreplaceable data in the system — everything else is derivable by
 * re-running a pass — so a line that will not parse is a person's lost work,
 * not noise to skip quietly.
 */
export function readAnnotations(dir: string): Annotation[] {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
  const out: Annotation[] = [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (line.trim().length === 0) return;
      let parsed: Annotation;
      try {
        parsed = JSON.parse(line) as Annotation;
      } catch {
        throw new Error(`${file}:${i + 1} is not valid JSON: ${line.slice(0, 80)}`);
      }
      if (!KINDS.includes(parsed.kind)) {
        throw new Error(`${file}:${i + 1} has unknown kind ${JSON.stringify(parsed.kind)}`);
      }
      out.push(parsed);
    });
  }
  return out;
}

/** Append-only. Nothing in this codebase may rewrite an existing line. */
export function appendAnnotation(dir: string, annotation: Annotation): void {
  fs.mkdirSync(dir, { recursive: true });
  const existing = readAnnotations(dir);
  if (existing.some((a) => a.id === annotation.id)) {
    throw new Error(`annotation id ${annotation.id} already exists`);
  }
  fs.appendFileSync(path.join(dir, FILE), `${JSON.stringify(annotation)}\n`, 'utf8');
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/annotations.test.ts && npx tsc --noEmit`
Expected: 7 passed, no type errors.

- [ ] **Step 6: Commit**

```bash
git add packages/dating data/annotations
git commit -m "feat(dating): the hand-authored annotation layer

Four kinds kept distinct because they mean different things: a correction
replaces a transcribed value, an addition creates a fact written nowhere, an
arbitration records which disagreeing source wins, a dating asserts by hand.

A malformed line throws and names its file and line rather than being skipped.
This directory is the only irreplaceable data in the system - everything else is
derivable by re-running a pass - so an unparseable line is lost work, not noise."
```

---

### Task 13: Dating proposals

**Files:**
- Create: `packages/dating/src/schema.ts`
- Create: `packages/dating/src/interpolate.ts`
- Create: `packages/dating/src/propose.ts`
- Test: `packages/dating/src/interpolate.test.ts`
- Test: `packages/dating/src/propose.test.ts`

**Interfaces:**
- Consumes: `Annotation` from Task 12; `log_entries` and `pages` from Tasks 10-11.
- Produces: `interpolatePosition(before: Fix, after: Fix, at: number): Position | null`, `distributeAcross(count, from, to): string[]`, `proposeForAlbum(...): Proposal[]`

- [ ] **Step 1: Write the failing interpolation test**

`packages/dating/src/interpolate.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { distributeAcross, interpolatePosition, type TimedFix } from './interpolate.ts';

const at = (iso: string, lat: number, lon: number): TimedFix => ({
  at: Date.parse(iso), lat, lon,
});

describe('interpolatePosition', () => {
  it('returns the midpoint at the midpoint in time', () => {
    const p = interpolatePosition(
      at('1999-12-04T00:00:00Z', 14, -42),
      at('1999-12-04T10:00:00Z', 15, -43),
      Date.parse('1999-12-04T05:00:00Z'),
    );
    expect(p?.lat).toBeCloseTo(14.5, 6);
    expect(p?.lon).toBeCloseTo(-42.5, 6);
  });

  it('returns the endpoints exactly', () => {
    const a = at('1999-12-04T00:00:00Z', 14, -42);
    const b = at('1999-12-04T10:00:00Z', 15, -43);
    expect(interpolatePosition(a, b, a.at)).toMatchObject({ lat: 14, lon: -42 });
    expect(interpolatePosition(a, b, b.at)).toMatchObject({ lat: 15, lon: -43 });
  });

  it('reports how far apart the two fixes were, which bounds the error', () => {
    const p = interpolatePosition(
      at('1999-12-04T00:00:00Z', 14, -42),
      at('1999-12-04T10:00:00Z', 15, -43),
      Date.parse('1999-12-04T05:00:00Z'),
    );
    expect(p?.spanHours).toBeCloseTo(10, 6);
  });

  it('refuses a time outside the pair rather than extrapolating', () => {
    // Beyond the last fix the boat could be anywhere. Saying nothing is the
    // honest answer; a linear guess would look like data.
    const a = at('1999-12-04T00:00:00Z', 14, -42);
    const b = at('1999-12-04T10:00:00Z', 15, -43);
    expect(interpolatePosition(a, b, Date.parse('1999-12-05T00:00:00Z'))).toBeNull();
  });

  it('returns null when the two fixes share a timestamp', () => {
    const a = at('1999-12-04T00:00:00Z', 14, -42);
    expect(interpolatePosition(a, { ...a, lat: 15 }, a.at)).toBeNull();
  });
});

describe('distributeAcross', () => {
  it('spreads photos evenly inside the window', () => {
    const out = distributeAcross(3, Date.parse('1999-08-04T00:00:00Z'), Date.parse('1999-08-08T00:00:00Z'));
    expect(out).toEqual(['1999-08-05', '1999-08-06', '1999-08-07']);
  });

  it('puts a single photo in the middle of the window', () => {
    const out = distributeAcross(1, Date.parse('1999-08-04T00:00:00Z'), Date.parse('1999-08-06T00:00:00Z'));
    expect(out).toEqual(['1999-08-05']);
  });

  it('returns nothing for an empty album', () => {
    expect(distributeAcross(0, 0, 1)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/interpolate.test.ts`
Expected: FAIL — `Cannot find module './interpolate.ts'`.

- [ ] **Step 3: Write the interpolation**

`packages/dating/src/interpolate.ts`:

```ts
export interface TimedFix {
  readonly at: number;
  readonly lat: number;
  readonly lon: number;
}

export interface Position {
  readonly lat: number;
  readonly lon: number;
  /** Hours between the two fixes. The error is bounded by how far apart they were. */
  readonly spanHours: number;
}

/**
 * Linear interpolation between two fixes.
 *
 * A boat under sail moves slowly and predictably enough for this to be worth
 * more than nothing, and the error is bounded by the gap between the fixes,
 * which is why `spanHours` travels with the answer.
 *
 * Outside the pair it returns null rather than extrapolating: beyond the last
 * fix the boat could be anywhere, and a linear guess would look like data.
 */
export function interpolatePosition(
  before: TimedFix,
  after: TimedFix,
  at: number,
): Position | null {
  const span = after.at - before.at;
  if (span <= 0) return null;
  if (at < before.at || at > after.at) return null;
  const t = (at - before.at) / span;
  return {
    lat: before.lat + (after.lat - before.lat) * t,
    lon: before.lon + (after.lon - before.lon) * t,
    spanHours: span / 3.6e6,
  };
}

/**
 * Spreads `count` photos evenly inside a window, as timestamps.
 *
 * Evenly, not at the edges: an album's photos were taken during a leg, not at
 * the instant it started and the instant it ended.
 *
 * Kept distinct from `distributeAcross` so a caller that needs to bracket a
 * photo against `TimedFix`es (as `propose.ts` does) can use the same instant
 * it derives the date string from — the two must never be computed
 * separately, or a photo's date and its bracket can silently disagree.
 */
export function distributeTimestamps(count: number, from: number, to: number): number[] {
  if (count <= 0) return [];
  const step = (to - from) / (count + 1);
  return Array.from({ length: count }, (_, i) => from + step * (i + 1));
}

/** Same spread, rendered as ISO dates. See `distributeTimestamps` for why the two are split. */
export function distributeAcross(count: number, from: number, to: number): string[] {
  return distributeTimestamps(count, from, to).map((t) => new Date(t).toISOString().slice(0, 10));
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/interpolate.test.ts && npx tsc --noEmit`
Expected: 8 passed, no type errors.

- [ ] **Step 5: Write the proposals schema**

`packages/dating/src/schema.ts`:

```ts
/**
 * Proposals, never facts.
 *
 * Their own store, read at index-build time through a read-only handle exactly
 * as the content store is. Nothing here is written into mcp-index.db: a rebuild
 * must not destroy them, and an inference must never become indistinguishable
 * from an EXIF reading.
 */
export const DATING_SCHEMA = `
CREATE TABLE IF NOT EXISTS proposals(
  photoId        INTEGER PRIMARY KEY,
  date           TEXT,
  dateSource     TEXT NOT NULL,   -- logbook-bracket | manual
  latitude       REAL, longitude REAL,
  positionSource TEXT,            -- logbook-interpolated | null
  evidence       TEXT NOT NULL,   -- JSON array of log_entry ids
  spanHours      REAL,
  -- proposed | manual. Describes the date column only: a manual (hand-dated)
  -- row can still carry a machine-interpolated position — read positionSource.
  confidence     TEXT NOT NULL,
  createdAt      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS proposals_date ON proposals(date);
`;
```

- [ ] **Step 6: Write the failing proposal test**

`packages/dating/src/propose.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { proposeForAlbum, type AlbumPhoto, type Window } from './propose.ts';

const window: Window = {
  from: Date.parse('1999-08-04T00:00:00Z'),
  to: Date.parse('1999-08-08T00:00:00Z'),
  fixes: [
    { at: Date.parse('1999-08-04T00:00:00Z'), lat: 38.7, lon: -9.1, id: 'l1' },
    { at: Date.parse('1999-08-08T00:00:00Z'), lat: 39.6, lon: -8.9, id: 'l2' },
  ],
};

// Deliberately not in ordinal order: a fixture that already happens to be
// scan-ordered can't tell a real sort from a missing one (item 6).
const photos: AlbumPhoto[] = [
  { id: 3, ordinal: 3 }, { id: 1, ordinal: 1 }, { id: 2, ordinal: 2 },
];

describe('proposeForAlbum', () => {
  it('dates every photo inside the window, in album order', () => {
    const out = proposeForAlbum(photos, window, []);
    const byId = new Map(out.map((p) => [p.photoId, p.date]));
    expect(byId.get(1)).toBe('1999-08-05');
    expect(byId.get(2)).toBe('1999-08-06');
    expect(byId.get(3)).toBe('1999-08-07');
  });

  it('carries the evidence and the span that bounds the error', () => {
    const out = proposeForAlbum(photos, window, []);
    expect(out[0]?.evidence).toEqual(['l1', 'l2']);
    expect(out[0]?.spanHours).toBeCloseTo(96, 0);
    expect(out[0]?.confidence).toBe('proposed');
  });

  it('interpolates a position between the surrounding fixes', () => {
    const out = proposeForAlbum(photos, window, []);
    expect(out[1]?.latitude).toBeGreaterThan(38.7);
    expect(out[1]?.latitude).toBeLessThan(39.6);
  });

  it('a hand dating wins, and the computed value is not even offered', () => {
    // All four annotation kinds outrank machine output. A dating is the
    // strongest: a person recognised the place.
    const out = proposeForAlbum(photos, window, [{
      id: 'ann_1', at: '2026-08-25T00:00:00Z', kind: 'dating',
      target: { type: 'photo', id: 2 },
      value: { date: '1999-08-04' },
    }]);
    const second = out.find((p) => p.photoId === 2);
    expect(second?.date).toBe('1999-08-04');
    expect(second?.confidence).toBe('manual');
    expect(second?.dateSource).toBe('manual');
  });

  it('proposes nothing when the album maps to no window', () => {
    expect(proposeForAlbum(photos, null, [])).toEqual([]);
  });

  it('cites no evidence and no span for a hand date outside every fix', () => {
    // A hand dating can place a photo anywhere, including six years outside
    // the album's window. The two boundary fixes did not date it — citing
    // them as evidence would be a claim the data does not support.
    const out = proposeForAlbum(photos, window, [{
      id: 'ann_1', at: '2026-08-25T00:00:00Z', kind: 'dating',
      target: { type: 'photo', id: 2 },
      value: { date: '2005-01-01' },
    }]);
    const second = out.find((p) => p.photoId === 2);
    expect(second?.date).toBe('2005-01-01');
    expect(second?.evidence).toEqual([]);
    expect(second?.spanHours).toBeNull();
    expect(second?.latitude).toBeNull();
    expect(second?.positionSource).toBeNull();
  });

  it('throws on a malformed annotation target id, naming both ids', () => {
    const bad = [{
      id: 'ann_bad', at: '2026-08-25T00:00:00Z', kind: 'dating' as const,
      target: { type: 'photo' as const, id: 'photo-two' },
      value: { date: '1999-08-04' },
    }];
    expect(() => proposeForAlbum(photos, window, bad)).toThrowError(/ann_bad/);
    expect(() => proposeForAlbum(photos, window, bad)).toThrowError(/photo-two/);
  });

  it('accepts a numeric-string target id', () => {
    const out = proposeForAlbum(photos, window, [{
      id: 'ann_num', at: '2026-08-25T00:00:00Z', kind: 'dating',
      target: { type: 'photo', id: '2' },
      value: { date: '1999-08-04' },
    }]);
    expect(out.find((p) => p.photoId === 2)?.dateSource).toBe('manual');
  });

  it('stays silent on a well-formed id that matches no photo in this album', () => {
    // The normal case, thousands of times over: an annotation for a photo
    // that simply isn't in this album. Not an error.
    const out = proposeForAlbum(photos, window, [{
      id: 'ann_elsewhere', at: '2026-08-25T00:00:00Z', kind: 'dating',
      target: { type: 'photo', id: 9999 },
      value: { date: '1999-08-04' },
    }]);
    expect(out).toHaveLength(3);
    expect(out.every((p) => p.dateSource === 'logbook-bracket')).toBe(true);
  });

  it('uses the exact timestamp that placed a photo to find its bracket, not a noon re-parse', () => {
    // Window wider than the fixes it contains: three photos spread evenly
    // across day1..day21 land on day6, day11 and day16 — day16 exactly on
    // the second fix. Re-parsing the date at noon UTC would push that photo
    // a few hours past its own fix and lose the bracket entirely.
    const wideWindow: Window = {
      from: Date.parse('1999-01-01T00:00:00Z'),
      to: Date.parse('1999-01-21T00:00:00Z'),
      fixes: [
        { at: Date.parse('1999-01-06T00:00:00Z'), lat: 10, lon: 0, id: 'l1' },
        { at: Date.parse('1999-01-16T00:00:00Z'), lat: 20, lon: 0, id: 'l2' },
      ],
    };
    const threePhotos: AlbumPhoto[] = [
      { id: 1, ordinal: 1 }, { id: 2, ordinal: 2 }, { id: 3, ordinal: 3 },
    ];
    const out = proposeForAlbum(threePhotos, wideWindow, []);
    const byId = new Map(out.map((p) => [p.photoId, p]));
    expect(byId.get(1)?.date).toBe('1999-01-06');
    expect(byId.get(2)?.date).toBe('1999-01-11');
    expect(byId.get(3)?.date).toBe('1999-01-16');
    for (const id of [1, 2, 3]) {
      expect(byId.get(id)?.spanHours).toBeCloseTo(240, 0);
      expect(byId.get(id)?.positionSource).toBe('logbook-interpolated');
    }
  });
});
```

- [ ] **Step 7: Run it to verify it fails**

Run: `npx vitest run src/propose.test.ts`
Expected: FAIL — `Cannot find module './propose.ts'`.

- [ ] **Step 8: Write the proposal logic**

`packages/dating/src/propose.ts`:

```ts
import type { Annotation } from './annotations.ts';
import { distributeTimestamps, interpolatePosition, type TimedFix } from './interpolate.ts';

export interface AlbumPhoto {
  readonly id: number;
  /** Position in the album's file order — the scan order, which for a roll of film is the shooting order. */
  readonly ordinal: number;
}

export interface IdentifiedFix extends TimedFix {
  readonly id: string;
}

export interface Window {
  readonly from: number;
  readonly to: number;
  readonly fixes: readonly IdentifiedFix[];
}

export interface Proposal {
  readonly photoId: number;
  readonly date: string;
  readonly dateSource: 'logbook-bracket' | 'manual';
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly positionSource: 'logbook-interpolated' | null;
  readonly evidence: readonly string[];
  readonly spanHours: number | null;
  /**
   * Describes `date` only. A hand dating (`'manual'`) says nothing about the
   * position: it can be `'manual'` while `latitude`/`longitude` are still
   * machine-interpolated — check `positionSource` for that half of the row.
   */
  readonly confidence: 'proposed' | 'manual';
}

/**
 * A `dating` annotation's `target.id` for a photo must resolve to that photo's
 * numeric id. `target.id` is `string | number` by contract (see
 * `annotations.ts`), so a typo like `'photo-two'` would otherwise become `NaN`
 * — matching no photo, indistinguishable from an annotation that was never
 * read. Throws instead, naming both ids, the same way a malformed line in the
 * source file throws rather than vanishing silently.
 */
function toPhotoId(annotation: Annotation): number {
  const raw = annotation.target.id;
  const id = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(id)) {
    throw new Error(
      `annotation ${annotation.id} has a malformed photo target id: ${JSON.stringify(raw)}`,
    );
  }
  return id;
}

/** Hand datings, keyed by photo id. They outrank every computed value. */
function handDatings(annotations: readonly Annotation[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const a of annotations) {
    if (a.kind !== 'dating' || a.target.type !== 'photo') continue;
    const value = a.value as { date?: unknown };
    if (typeof value.date === 'string') out.set(toPhotoId(a), value.date);
  }
  return out;
}

function surrounding(fixes: readonly IdentifiedFix[], at: number): [IdentifiedFix, IdentifiedFix] | null {
  for (let i = 1; i < fixes.length; i += 1) {
    const before = fixes[i - 1] as IdentifiedFix;
    const after = fixes[i] as IdentifiedFix;
    if (at >= before.at && at <= after.at) return [before, after];
  }
  return null;
}

/**
 * A date and a position for each photo, with the evidence that produced them.
 *
 * Nothing here is a fact. Every row says where it came from and how wide the
 * bracket was, so a reader can weigh it — and a hand dating replaces it outright
 * rather than being averaged with it.
 */
export function proposeForAlbum(
  photos: readonly AlbumPhoto[],
  window: Window | null,
  annotations: readonly Annotation[],
): Proposal[] {
  const byHand = handDatings(annotations);
  if (window === null) {
    return photos
      .filter((p) => byHand.has(p.id))
      .map((p) => ({
        photoId: p.id, date: byHand.get(p.id) as string, dateSource: 'manual' as const,
        latitude: null, longitude: null, positionSource: null,
        evidence: [], spanHours: null, confidence: 'manual' as const,
      }));
  }

  const ordered = [...photos].sort((a, b) => a.ordinal - b.ordinal);
  const spread = distributeTimestamps(ordered.length, window.from, window.to);

  return ordered.map((photo, i) => {
    const hand = byHand.get(photo.id);
    // The timestamp that places the photo must be the same one that looks up
    // its bracket, or the two can drift (item 3: a re-parsed date can land a
    // few hours past the fix it was computed from). A hand dating has no
    // such timestamp; noon UTC of the stated day is the honest reading for it.
    const at = hand !== undefined ? Date.parse(`${hand}T12:00:00Z`) : (spread[i] as number);
    const date = hand ?? new Date(at).toISOString().slice(0, 10);
    const pair = surrounding(window.fixes, at);
    const position = pair === null ? null : interpolatePosition(pair[0], pair[1], at);
    return {
      photoId: photo.id,
      date,
      dateSource: hand === undefined ? ('logbook-bracket' as const) : ('manual' as const),
      latitude: position?.lat ?? null,
      longitude: position?.lon ?? null,
      positionSource: position === null ? null : ('logbook-interpolated' as const),
      // No pair, no claim: citing fixes or a span that did not bracket this
      // date would assert evidence the data does not support (item 1).
      evidence: pair === null ? [] : [pair[0].id, pair[1].id],
      spanHours: position?.spanHours ?? null,
      confidence: hand === undefined ? ('proposed' as const) : ('manual' as const),
    };
  });
}
```

- [ ] **Step 9: Run the tests**

Run: `npx vitest run && npx tsc --noEmit`
Expected: all passed, no type errors.

- [ ] **Step 10: Commit**

```bash
git add packages/dating
git commit -m "feat(dating): propose dates and positions with their evidence

Nothing here is a fact. Every proposal carries the log entries that produced it
and the width of the bracket that bounds its error, so a reader can weigh it, and
a hand dating replaces it outright rather than being averaged with it.

Interpolation refuses to extrapolate beyond the surrounding pair: past the last
fix the boat could be anywhere, and a linear guess would look like data."
```

---

### Task 14: Wire the proposals to real albums, and document

**Files:**
- Create: `packages/dating/src/bracket.ts`
- Create: `packages/dating/src/cli.ts`
- Test: `packages/dating/src/bracket.test.ts`
- Modify: `CLAUDE.md` (status section)
- Modify: `mcp_spec.md` (note the proposals store)

**Interfaces:**
- Consumes: everything above.
- Produces: `windowForAlbum(db, albumPath): Window | null`, and the `propose-dates` command.

- [ ] **Step 1: Write the failing bracket test**

`packages/dating/src/bracket.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { placeTermsFor } from './bracket.ts';

describe('placeTermsFor', () => {
  it('pulls place names out of an album path, dropping the date prefix', () => {
    expect(placeTermsFor('1998-1999/1999-03 Lisboa Madere')).toEqual(['lisboa', 'madere']);
  });

  it('ignores the numeric prefix, which is not a month', () => {
    // 1999-03 Lisboa Madere is leg 3, in September. 1999-01 Maldives (mars) is
    // prefixed 01 while its own name says March. The prefix is not evidence.
    expect(placeTermsFor('1998-1999/1999-01 Maldives (mars)')).toEqual(['maldives', 'mars']);
  });

  it('drops words too short or too common to identify a place', () => {
    expect(placeTermsFor('2003-toCheck/2003-47 - Transat Diogene')).toEqual(['transat', 'diogene']);
  });

  it('returns nothing for an album with no place in its name', () => {
    expect(placeTermsFor('1998-1999/1999')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/bracket.test.ts`
Expected: FAIL — `Cannot find module './bracket.ts'`.

- [ ] **Step 3: Write the bracket**

`packages/dating/src/bracket.ts`:

```ts
import type Database from 'better-sqlite3';
import type { IdentifiedFix, Window } from './propose.ts';

/** Noise words that appear in album names and identify nothing. */
const STOP = new Set(['to', 'check', 'tocheck', 'the', 'les', 'des', 'de', 'du', 'et', 'a']);

/**
 * Place names from an album path.
 *
 * The numeric prefix is deliberately dropped. `1999-03 Lisboa Madere` looks like
 * March but the Word narrative dates that departure 23 September 1999, and
 * `1999-01 Maldives (mars)` is prefixed 01 while its own name says March. The
 * prefix is sometimes a month and sometimes a rank, and nothing in the string
 * says which — so it is not used as evidence at all.
 */
export function placeTermsFor(albumPath: string): string[] {
  const leaf = albumPath.split('/').pop() ?? '';
  return leaf
    .replace(/^\d{4}(?:-\d{1,2})?/u, ' ')
    .split(/[^\p{L}]+/u)
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/u.test(w));
}

/**
 * The span of log entries whose remarks or place names mention this album.
 *
 * Only entries carrying a coordinate can bound a window, since the whole point
 * is to interpolate a position inside it.
 */
export function windowForAlbum(db: Database.Database, albumPath: string): Window | null {
  const terms = placeTermsFor(albumPath);
  if (terms.length === 0) return null;

  const like = terms.map(() => '(lower(coalesce(remark, \'\')) LIKE ? OR lower(coalesce(placeName, \'\')) LIKE ?)').join(' OR ');
  const params = terms.flatMap((t) => [`%${t}%`, `%${t}%`]);
  const matched = db.prepare(
    `SELECT date, time FROM log_entries WHERE ${like} ORDER BY date, coalesce(time, '00:00')`,
  ).all(...params) as { date: string; time: string | null }[];
  if (matched.length === 0) return null;

  const first = matched[0] as (typeof matched)[number];
  const last = matched[matched.length - 1] as (typeof matched)[number];
  const from = Date.parse(`${first.date}T${first.time ?? '00:00'}:00Z`);
  const to = Date.parse(`${last.date}T${last.time ?? '23:59'}:00Z`);

  const fixes = db.prepare(
    `SELECT id, date, time, latitude, longitude FROM log_entries
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL
        AND date >= ? AND date <= ?
      ORDER BY date, coalesce(time, '00:00')`,
  ).all(first.date, last.date) as {
    id: string; date: string; time: string | null; latitude: number; longitude: number;
  }[];

  return {
    from,
    to: to > from ? to : from + 3.6e6,
    fixes: fixes.map((f): IdentifiedFix => ({
      id: f.id,
      at: Date.parse(`${f.date}T${f.time ?? '12:00'}:00Z`),
      lat: f.latitude,
      lon: f.longitude,
    })),
  };
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run && npx tsc --noEmit`
Expected: all passed, no type errors.

- [ ] **Step 5: Write the CLI**

`packages/dating/src/cli.ts`:

```ts
#!/usr/bin/env -S npx tsx
import path from 'node:path';
import Database from 'better-sqlite3';
import { readAnnotations } from './annotations.ts';
import { windowForAlbum } from './bracket.ts';
import { proposeForAlbum, type AlbumPhoto } from './propose.ts';
import { DATING_SCHEMA } from './schema.ts';

const TARGET = process.env['LR_TARGET'] ?? '/Volumes/OWC Envoy Ultra/Pictures/lightroom';
const REPO = process.env['LR_REPO'] ?? path.resolve(import.meta.dirname, '../../..');

function proposeDates(): void {
  const index = new Database(path.join(TARGET, 'work', 'mcp-index.db'), { readonly: true, fileMustExist: true });
  const documents = new Database(path.join(TARGET, 'work', 'documents.db'), { readonly: true, fileMustExist: true });
  const store = new Database(path.join(TARGET, 'work', 'dating.db'));
  store.exec(DATING_SCHEMA);
  const annotations = readAnnotations(path.join(REPO, 'data', 'annotations'));

  try {
    // Only photos with no real capture date. 1 000 of the 1 601 spanning
    // 1998-2002 are scans of film whose EXIF holds the date they were digitised.
    const albums = index.prepare(
      `SELECT albumPath, COUNT(*) n FROM photos
        WHERE year BETWEEN 1998 AND 2003
          AND (captureDate IS NULL OR captureDate NOT LIKE year || '%')
          AND albumPath IS NOT NULL
        GROUP BY albumPath ORDER BY albumPath`,
    ).all() as { albumPath: string; n: number }[];

    const write = store.prepare(
      `INSERT INTO proposals(photoId, date, dateSource, latitude, longitude,
                             positionSource, evidence, spanHours, confidence, createdAt)
       VALUES (@photoId, @date, @dateSource, @latitude, @longitude,
               @positionSource, @evidence, @spanHours, @confidence, @createdAt)
       ON CONFLICT(photoId) DO UPDATE SET
         date = excluded.date, dateSource = excluded.dateSource,
         latitude = excluded.latitude, longitude = excluded.longitude,
         positionSource = excluded.positionSource, evidence = excluded.evidence,
         spanHours = excluded.spanHours, confidence = excluded.confidence`,
    );
    const now = new Date().toISOString();
    let total = 0, unmatched = 0;

    for (const album of albums) {
      const window = windowForAlbum(documents, album.albumPath);
      if (window === null) {
        unmatched += album.n;
        process.stdout.write(`  ${album.albumPath}: no window (${album.n} photos)\n`);
        continue;
      }
      const photos = index.prepare(
        `SELECT id, coalesce(sequence, id) AS ordinal FROM photos
          WHERE albumPath = ? AND (captureDate IS NULL OR captureDate NOT LIKE year || '%')
          ORDER BY path`,
      ).all(album.albumPath) as AlbumPhoto[];

      const proposals = proposeForAlbum(photos, window, annotations);
      const run = store.transaction(() => {
        for (const p of proposals) {
          write.run({ ...p, evidence: JSON.stringify(p.evidence), createdAt: now });
        }
      });
      run();
      total += proposals.length;
      process.stdout.write(`  ${album.albumPath}: ${proposals.length} proposed\n`);
    }
    process.stdout.write(`\n${total} proposals written, ${unmatched} photos with no window\n`);
  } finally {
    index.close(); documents.close(); store.close();
  }
}

const command = process.argv[2];
if (command === 'propose-dates') proposeDates();
else {
  process.stderr.write('usage: cli.ts propose-dates\n');
  process.exitCode = 1;
}
```

- [ ] **Step 6: Run it**

```bash
cd packages/dating && npm run propose-dates
```

Expected: a line per album, and a total. Then sanity-check that no proposal
lands outside the voyage:

```bash
sqlite3 "/Volumes/OWC Envoy Ultra/Pictures/lightroom/work/dating.db" \
  "SELECT MIN(date), MAX(date), COUNT(*) FROM proposals;"
```

Expected: dates between 1998-07-08 (the logbook's first page) and 2003.
Anything outside that window means a bracket matched the wrong album.

- [ ] **Step 7: Update the project documentation**

In `CLAUDE.md`, add to the Status section:

```markdown
- Phase 4 (corpus and dating) — **stage 1 in progress.** Specified in
  `docs/superpowers/specs/2026-08-25-corpus-and-dating-design.md`, plan in
  `docs/superpowers/plans/2026-08-25-corpus-and-dating.md`.
  `packages/documents` transcribes the logbook (opens 8 July 1998) and
  Ghislaine's parallel diary, and parses the ruled table into `log_entries`.
  `packages/dating` proposes a date and position for the 1 000 photos of
  1998-2002 that have neither — never writing into `mcp-index.db`.

  Two parsing traps, both found by reading real pages: positions are
  degrees-and-minutes (`14.43.9N` is 14°43.9′), and **the table's column order
  changes between pages**, so the header is read per page.

  Hand-authored corrections live in `data/annotations/*.jsonl`, tracked in git.
  It is the only irreplaceable directory in the repository.
```

In `mcp_spec.md`, after the section on the content store, add:

```markdown
### The dating store

`work/dating.db` holds *proposals*, never facts: a date and position inferred
for a photograph from the ship's logbook, with the log entries that produced it
and the width of the bracket that bounds its error. `build-index` reads it
through a read-only handle exactly as it reads the content store, and never
writes into it. A proposed date must never become indistinguishable from an EXIF
reading.
```

- [ ] **Step 8: Run everything and commit**

```bash
cd packages/documents && npm test && npx tsc --noEmit
cd ../dating && npm test && npx tsc --noEmit
cd ../photo-index && npm test && npx tsc --noEmit
cd ../.. && git add -A
git commit -m "feat(dating): bracket albums against the logbook and document stage 1

The album prefix is not used as evidence. 1999-03 Lisboa Madere looks like March
but the Word narrative dates that departure 23 September 1999, and 1999-01
Maldives (mars) is prefixed 01 while its own name says March. The prefix is
sometimes a month and sometimes a rank, and nothing in the string says which, so
the bracket matches on place names alone."
```

---

## Self-Review

**Spec coverage.** Every section of the design maps to a task: the reorganisation
(1), the three stores (2, 10, 13), page extraction (3), the typed narratives (4),
position parsing (5), the plausibility check (6), transcription including the
partial-transcription and marked-gap requirements (7, 8, 9, 11), annotations with
all four kinds and the `page` target (12), and the dating algorithm with its
bracket/order/distribute/interpolate steps (13, 14).

**Two spec requirements deliberately deferred**, because stage 1 has no surface
to exercise them and building them blind would be guessing:

- `apply-annotations` as a command. Task 12 builds and tests the reader and the
  writer; projecting a `correction` over a derived store needs the stage-3
  editing surface to produce corrections in the first place. `propose-dates`
  already honours `dating` annotations, which is the kind that matters now.
- `passages_fts` population. The table is created in Task 2 and left empty. The
  written corpus is a few hundred passages — a `LIKE` scan answers in
  milliseconds — and the spec's own argument is that value here is in the links,
  not in retrieval.

**Type consistency.** `Fix` in `plausibility.ts` (id, at as ISO string, nullable
lat/lon) is deliberately distinct from `TimedFix` in `interpolate.ts` (at as
epoch ms, non-null lat/lon): the first describes what a transcription produced,
the second what interpolation requires, and conflating them would let a fix with
no position reach the interpolator. `Window.fixes` is `IdentifiedFix`, which
extends `TimedFix` with the id `Proposal.evidence` records.

**Known gap.** Task 14's `windowForAlbum` matches album place names against
logbook remarks with `LIKE`. On a corpus this small that is the right amount of
machinery, but it will match nothing for albums whose names name no place — the
CLI reports those as `no window` rather than guessing, and they are exactly the
photos a hand `dating` annotation is for.

---

Plan complete and saved to `docs/superpowers/plans/2026-08-25-corpus-and-dating.md`.
