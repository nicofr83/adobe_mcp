# Corpus and dating — stage 1 design

Phase 4 of `adobe_mcp`. Bringing the family's written record alongside the photo
library, and using it to give back the dates and positions the photographs lost.

Companion to `mcp_spec.md` (the photo server) and `content_index_spec.md` (the
visual content layer). This document specifies **stage 1 only**. Stages 2-4 are
sketched at the end so the data model does not paint them into a corner.

## Why this first

The photo index knows *what* and *who*. For the years the family lived aboard,
it does not know *when* or *where*.

Measured on the live index, 2026-08-25:

| Year | Photos | With a real capture date | With GPS |
|---|---|---|---|
| 1998 | 22 | 4 | 0 |
| 1999 | 196 | 6 | 0 |
| 2000 | 223 | 35 | 79 |
| 2001 | 389 | 132 | 289 |
| 2002 | 771 | 424 | 331 |
| **Total** | **1 601** | **601** | **699** |

**1 000 photos carry no real date and 902 carry no position.** They are scans of
film, digitised between 2013 and 2017; their EXIF holds the scan date. The year
comes from the album's folder name, nothing more.

The ship's logbook opens **8 July 1998** — its title page says so — and runs to
2002/2003. It covers this whole span and then some. Its ruled pages carry a date
and a time on every line, and a GPS position from the departure of August 1999
onwards; before that the Position column holds place names (`N Alcantara`,
`Arrivée Cascais`). It is not another source to search. **It is the missing
metadata.**

That is the deliverable of stage 1: a transcribed corpus, a structured log, and
a defensible date and position proposed for photographs that have neither.

### The album prefix is not a date

`1999-03 Lisboa Madere` looks like March 1999. The Word narrative says the
departure from Lisbon towards Madeira was **23 September 1999**. And
`1999-01 Maldives (mars)` is prefixed `01` while its own name says March.

The prefix is sometimes a month, sometimes a rank, and there is no way to tell
which from the string. `dateSource` already records the ambiguity honestly —
`folder-sequence` for 115 of the 196 photos of 1999, `folder-month-assumed` for
74. **Stage 1 must not treat the prefix as evidence.** The logbook is the
authority; the prefix is at most a tie-breaker between two candidate windows.

## The sources

Five, in three shapes. All measured, not assumed.

| Source | Shape | Volume | State |
|---|---|---|---|
| Ship's logbook | handwritten, prose **+ a ruled table**, pasted photos and ephemera | **52 pages**, 8 Jul 1998 - Jun 2002 | scanned, `docs/journal de bord/` |
| *Ma vie*, Ghislaine | handwritten, linear prose, dated headings | **103 pages** | scanned, `docs/ma vie/` |
| Word narratives | typed, `.doc` (Word 9.0, 2000-2001) | 5 files, ~10 400 words | on disk |
| cuvillier.net | FrontPage HTML | 93 `.htm`, 314 MB | on disk, `docs/web_site/` |
| Photo index | SQLite | 42 913 photos | built, `work/mcp-index.db` |

### The two handwritten documents are different problems

`docs/pre-doc/journal_de_bord.jpeg` is a collage: prose running in three
directions, a calendar page glued in (`AGOSTO 3 — D-DAY !!!`), a printed harbour
guide clipping, ink bleeding through from the reverse — **and a ruled log table**:

```
Date | Cap | Vent | Loc. | Baro | Moteur | Position       | Remarques
4/8/99 14:00  W  W/15  5705.8  1016  2652  —              Départ de Lisboa vers Cascais
       17:02              5717.9  1016  2654.4  38.40.9N 9.27.6W
5/8/99  7:00   ...                          38.42N 2.24.8W  Départ de Cascais
```

`docs/pre-doc/ma_vie.jpeg` is the easy case: regular hand, squared paper, one
direction, dated headings (`Vendredi 20 Août`), page numbers. It is Ghislaine's
**parallel diary of the same voyage**, not a life story — its first page is
`Mercredi 4 Août 99`, and it describes the same afternoon the logbook records as
`4/8/99 14:00 — Départ de Lisboa vers Cascais`. Two witnesses to one day, one to
the hour.

Both are French cursive. **The OCR already in the project cannot read them** —
macOS Vision is built for print. Transcription needs a vision model. At under
100 pages the cost is negligible and full human review is affordable, which is
what makes the handwriting tractable rather than a research project.

### What the scans actually contain

Measured on the two sampled PDFs, 2026-08-25.

**The embedded text layer is worthless and must be discarded.** Both PDFs carry
one — 32 235 characters for the logbook, 14 464 for *Ma vie* — produced by the
scanner's own OCR on cursive. It reads `Hercredi Aott 39` for `Mercredi Août 99`
and degrades from there. This is a trap, not a shortcut: every PDF library will
extract it happily, and a pipeline that uses it as a starting point or a
fallback will silently ingest noise. Take the page images, ignore the text.

**Resolution is the one real weakness.** Every page holds an image of roughly
800×1200 pixels, whatever the declared page box says — the box varies from
156×241 to 612×1008 points while the pixels do not, so the nominal DPI (92 to
403) is meaningless. The phone photographs taken earlier are **3213×5712**:
four times the linear resolution, sixteen times the pixels.

**Tested, and sufficient.** Page 24 of the sample is mid-Atlantic and full of
coordinates; 26 fixes were read off it by eye and all 26 pass the 15-knot
plausibility check, averaging 6 knots over 711 km. The prose remarks are harder
and will transcribe partially. That is the expected outcome, not a failure —
see below.

**No re-scanning**, then. Beyond being unnecessary it would be harmful: the
logbook's spread is one semantic unit, the free notes above being a commentary
on the period the ruled table below covers, and isolating the coordinate pages
would sever that.

**The pages carry more than handwriting.** Pasted-in photographs, a child's
drawing of the Portuguese flag, the boat's business card (`Funiculi Funiculà —
Nicolas, Ghislaine, Gaëtan, Hugo CUVILLIER`), a hotel guest card reading
`chegada 23.12.98 / partida 02.01.99`, tickets, harbour-guide clippings.

Two consequences. Dated ephemera are **date anchors in their own right** — the
hotel card fixes a week without any inference. And a pasted photograph is a
**direct photo-to-page link that needs no dating at all**: the photograph is on
the page. Where such a print is also among the library's scans, the join is
proven rather than estimated, which is stronger than anything the bracketing
algorithm below can produce.

**Page geometry is irregular.** A single scanned image is often a *spread* —
the bottom of one leaf above the spiral binding and the top of the next below
it — and some are rotated 90°. Transcription must detect orientation and must
not assume one image is one page. Getting this wrong is silent: a rotated page
returns less text, not an error, which is precisely how the EXIF-orientation bug
went unnoticed in the photo pass.

### The Word narratives and their HTML twins

Five `.doc` files under `docs/web_site/1999/Download/`, authored by Nicolas
CUVILLIER, written February 2000 to February 2001, ~2 100-3 200 words each.

`04-Venezuela 01.doc` is **corrupted** — `file` reports `Can't read SAT`, the OLE
sector allocation table. This costs nothing: `docs/web_site/1999/Venez01.htm` is
a complete twin of the same text, verified by matching its opening sentence
against the fragment recoverable from the damaged binary.

Six narrative pages under `docs/web_site/1999/` hold ~16 500 words between them
(`funfun1`, `Transat`, `Caraibe`, `VersTrinidad`, `Venez01`, `Venez02`), which is
the same narrative as the Word files. **Prefer the HTML**: it is complete,
readable without a converter, and immune to the OLE damage.

**Encoding: `cp1252`, never `latin-1`.** No page declares a charset. Decoded as
latin-1, the typographic apostrophe (byte `0x92`) becomes a C1 control character
and vanishes on output — `d'un cyclone` reads `dun cyclone`. The text still
*looks* fine, which is what makes the mistake survive a casual check.

One precision, because it decides which tool is safe. The WHATWG Encoding
standard **aliases the label `latin1` to windows-1252**, so
`new TextDecoder('latin1')` is not the hazard — it decodes `0x92` correctly. The
hazard is the byte-for-codepoint path: Node's `Buffer.toString('latin1')`,
`readFileSync(path, 'latin1')`, and Python's `open(..., encoding='latin-1')`.
Those are exactly the calls a reader reaches for, and the ones that lose the
apostrophe.

### Total size, and what follows from it

The typed sources measure **~16 500 words** (the six HTML narratives; the Word
files are the same text). The handwritten pages are not yet scanned, so their
word count is an estimate: under 100 pages of the density seen in the two
samples puts the whole written corpus somewhere around **35 000 to 45 000
words** — small enough to fit in one model context, and small enough that the
estimate being wrong by half changes nothing below.

So stage 1 builds **no search infrastructure for text**. No embeddings, no
vector store, no chunking strategy. The photo library needed all of that because
it has 42 913 items; the written record has a few hundred passages. The value
here is in the **links**, not in retrieval.

## Repository reorganisation

`adobe_mcp` becomes a monorepo. The current layout stopped describing its own
contents once `mcp/` grew a content pass and a Swift helper.

```
packages/
  photo-index/      what is now mcp/ — the photo index and its MCP server
  documents/        NEW — ingestion, transcription, the written corpus
  dating/           NEW — the log table, and proposing dates for photos
apps/
  web/              stage 3 — placeholder, nothing in it yet
extractor/          what is now phase_1/ — unchanged, feature-complete
data/
  annotations/      NEW — hand-authored facts, JSONL, tracked in git
docs/
  pre-doc/          scans, gitignored
  web_site/         314 MB FrontPage dump, gitignored
  superpowers/      plans and specs
```

Rules:

- **`mcp/` moves wholesale to `packages/photo-index/`.** Its 80 tests, its
  `.mcp.json` entry and its scripts must keep working; the move is a rename plus
  a path fix, never a rewrite.
- `phase_1/extractor/` becomes `extractor/`. It is finished and untouched.
- **No package depends on another's internals.** `dating` reads the photo index
  through a query module `photo-index` exports, not by opening its SQLite file.
- `docs/web_site/` and `docs/pre-doc/` stay **out of git** — 314 MB, backed up
  elsewhere, and not the project's to version.

The reorganisation lands as its own commit, with tests green before and after,
so a regression is attributable to the move rather than to the new work.

## Data model

Three stores, and the boundary between them is the point.

### 1. `data/annotations/*.jsonl` — hand-authored, in git

Everything Nicolas types or dictates. Corrections, memories, arbitrations,
manual datings.

**This is the only irreplaceable data in the system.** Every other byte is
derivable: re-transcribe the scans, re-parse the HTML, rebuild the index. A
hand-typed correction exists nowhere else.

It is also tiny — hundreds of lines, not millions. So it lives as **text in
git**: backed up by every clone and every push, diffable, and the history shows
how a judgement changed over time. Binary in git would give none of that.

One JSONL line per fact, append-only:

```jsonc
{ "id": "ann_0001", "at": "2026-08-25T14:02:11Z", "kind": "correction",
  "target": { "type": "passage", "id": "log_1999-08-04_1700" },
  "field": "position", "value": "38.40.9N 9.27.6W",
  "was": "38.4O.9N 9.27.6W", "note": "O majuscule lu pour un zéro" }

{ "id": "ann_0002", "at": "2026-08-25T14:05:40Z", "kind": "dating",
  "target": { "type": "photo", "id": 12345 },
  "value": { "date": "1999-08-05", "confidence": "certain" },
  "note": "c'est l'arrivée à Figueira, on reconnaît le môle" }
```

Four kinds, deliberately distinct because they mean different things:

| `kind` | Meaning | Effect |
|---|---|---|
| `correction` | a transcribed value is wrong | replaces the transcribed value |
| `addition` | a fact written nowhere | creates a new fact with no source document |
| `arbitration` | two sources disagree | records which one wins, and why |
| `dating` | a date or place asserted by hand | outranks every computed proposal |

`target.type` is `passage`, `log_entry`, `photo` **or `page`**. A page target is
what "I am looking at this scan and I know what it says" produces — a reading of
an illegible span, or a memory the page merely prompted and that is written
nowhere on it. Both are facts about the page, attached to nothing narrower,
and neither has anywhere to live if a page cannot be pointed at.

**All four outrank machine output.** They are never overwritten by a re-run;
a re-transcription that contradicts a `correction` is flagged, not applied.

### 2. `work/documents.db` — derived, rebuildable

```sql
CREATE TABLE documents(
  id        TEXT PRIMARY KEY,      -- 'logbook', 'ma-vie', 'web/1999/Transat'
  kind      TEXT NOT NULL,         -- 'handwritten' | 'typed' | 'html'
  title     TEXT NOT NULL,
  author    TEXT,
  sourcePath TEXT NOT NULL,
  pages     INTEGER,
  sha256    TEXT NOT NULL          -- of the source file, so a re-scan is detectable
);

-- A page is an ENTITY, not an attribute of a passage.
--
-- A project will associate pages ("/BandeDessinee/ArriveeAMadere holds these
-- four logbook pages"), the app will display them, and a person will type in
-- what the transcription could not read. All three need something stable to
-- point at. As a column on `passages` a page could not be referenced, could not
-- carry an annotation of its own, and would duplicate its image path once per
-- passage.
--
-- One scanned image is often a SPREAD of two leaves; `imagePath` plus `region`
-- lets two pages share one image without cropping files on disk.
--
-- In the logbook the spread is not two unrelated leaves: the top is free notes,
-- drawings and pasted ephemera ABOUT the period the ruled table below it covers.
-- They are one unit and must not be separated — which is also why the
-- coordinate-bearing pages are NOT re-scanned in isolation.
CREATE TABLE pages(
  id         TEXT PRIMARY KEY,     -- 'logbook/p007'
  documentId TEXT NOT NULL REFERENCES documents(id),
  ordinal    INTEGER NOT NULL,     -- order within the document
  label      TEXT,                 -- the number written on the page, if any
  imagePath  TEXT NOT NULL,        -- addressable file, stable path, not a PDF blob
  region     TEXT,                 -- 'x,y,w,h' when this page is half a spread
  rotation   INTEGER NOT NULL DEFAULT 0,

  -- Span covered by this page, derived from its log entries. Denormalised on
  -- purpose: "which pages cover the arrival at Madeira" is the question a person
  -- asks when building a project, and it should be one indexed range scan rather
  -- than an aggregate over log_entries every time.
  startAt    TEXT,                 -- ISO datetime of the first entry
  endAt      TEXT,                 -- ISO datetime of the last
  startLat   REAL, startLon REAL,
  endLat     REAL, endLon   REAL
);

CREATE INDEX IF NOT EXISTS pages_span ON pages(documentId, startAt, endAt);

CREATE TABLE passages(
  id         TEXT PRIMARY KEY,
  documentId TEXT NOT NULL REFERENCES documents(id),
  pageId     TEXT REFERENCES pages(id),
  ordinal    INTEGER NOT NULL,     -- order within the document
  text       TEXT NOT NULL,
  dateFrom   TEXT,                 -- ISO, when the passage states or implies one
  dateTo     TEXT,
  confidence TEXT NOT NULL         -- 'transcribed' | 'reviewed' | 'uncertain'
);

CREATE VIRTUAL TABLE passages_fts USING fts5(
  text, title, content='', tokenize='unicode61 remove_diacritics 2'
);
```

A passage reaches its scan through its page. **A transcription is a claim about
an image, never a replacement for it** — on handwriting that distinction is the
difference between an archive and a guess.

### 3. `work/logbook.db` — the ruled table, as records

Its own table rather than annotated prose, because it is used to *compute*, not
to read: interpolating a position between two fixes, bracketing a photograph
between two entries.

```sql
CREATE TABLE log_entries(
  id        TEXT PRIMARY KEY,      -- 'log_1999-08-04_1700'
  pageId    TEXT NOT NULL REFERENCES pages(id),
  date      TEXT NOT NULL,         -- ISO
  time      TEXT,                  -- 'HH:MM'
  latitude  REAL, longitude REAL,  -- decimal, converted from the DMS on the page
  rawPosition TEXT,                -- '38.40.9N 9.27.6W' exactly as written
  placeName TEXT,                  -- what the Position column holds before Aug 1999
  heading   TEXT, wind TEXT, baro REAL, engineHours REAL,
  remark    TEXT,
  fixConfidence    TEXT NOT NULL,  -- for date, time, position
  remarkConfidence TEXT NOT NULL   -- for the prose remark
);
```

**Two confidence columns, because the row has two halves.** The ruled columns are
short, isolated, printed between rules: a date, a time, a coordinate. The remark
is dense cursive running to the edge of the page. They will not be read equally
well, and one figure covering both would either understate the dates or overstate
the prose. Splitting them lets the dating algorithm trust a `fixConfidence` it
can defend while the remark beside it is still marked uncertain.

`rawPosition` is kept verbatim beside the parsed pair. A DMS reading is exactly
where a vision model will slip, and keeping the original string means a bad
conversion is correctable later without re-reading the page.

### Two parsing traps, both found by reading real pages

**Positions are degrees-and-minutes, never decimal degrees.** `14.43.9N` is
14°43.9′N, not 14.439°. The proof is in the sequence: the page runs `14.54N`
then `15.02N` — minutes roll over from 54 to 02 as the degree increments. Read
as decimal, that pair is 48 km wrong and looks perfectly reasonable. The parser
must reject minutes ≥ 60, which is a free assertion that the format is what it
claims to be.

**The column order changes between pages.** Page 7 heads its table
`Date | Cap | Vent | Loc | Baro | Moteur | Position | Remarques`; page 24 heads
it `Date | Vent | Cap | Baro | Loc | Moteur | Position | Remarques`. Cap and
Vent are swapped, and so are Baro and Loc. A parser with a fixed column map
would record a heading of 1016 and a barometer of 273 without complaining.
**Read the header row on every page** and map by name.

### The plausibility check

A boat under sail averages 5-8 knots and this one logged a 10-knot peak
(`Pointe à 10 noeuds au GPS`, page 24). So between two timestamped fixes the
distance has a ceiling, and a fix that needs more than **15 knots** to reach is
wrong rather than fast.

Verified on page 24, transcribed by eye: 26 fixes across the Atlantic crossing,
711 km over 65 hours, **0 flagged at 15 knots**, the run averaging about 6 knots.

A flag does not say which value is wrong. In testing it caught three different
faults, and telling them apart needs a person:

- **a misread digit** — the thing the check is for;
- **a skipped row** — an early run flagged 11 knots purely because the
  transcription had omitted an intermediate fix;
- **a misread time** — a guessed timestamp implied 13.5 knots while both
  positions around it were correct.

So a flag **asks**, it does not correct. It surfaces the two fixes, their page
image and the implied speed, and a human resolves it — which is the same
principle as a marked illegible span, applied to numbers.

What the ceiling costs: at 15 knots a misread **degree** of longitude (107 km at
this latitude) is still caught on any gap under about four hours, while a misread
**ten minutes** (18 km) passes unnoticed. The check is a guard against gross
error, not a proof of correctness.

## Transcription

One pass per page image, through a vision model, producing structured output.
Under 100 pages: no batching, no resume machinery, no rate limiting. Contrast
with `build-content`, which needed all three for 42 000 photos.

Two prompts, because the two page types are different problems:

- **prose** — transcribe verbatim, preserve paragraph breaks, mark illegible
  spans explicitly rather than guessing, extract any date heading.
- **table** — one record per ruled line, with the column names from the page.
  Empty cells stay empty; a blank must never be filled by carrying the line
  above down.

A page can be both — the logbook spread is prose above and table below — so the
pass classifies each page first and may run both prompts on one image.

**Every transcription is a claim.** It carries `confidence: 'transcribed'` until
a human marks it `reviewed`. Nothing downstream may present a `transcribed`
value as fact without saying so.

### A partial transcription is a success, not a failure

*Ma vie* is clean and will transcribe well. The logbook's prose will not. But its
ruled columns — the date, the time, the coordinate — are short, isolated and
printed between rules, and those are what the dating depends on.

So stage 1 is **not** trying to read every word. A logbook page whose fixes came
out clean and whose remark came out half-legible is a working result: the fix
does its job, and the remark is filled in later by a person reading the page on
screen. The design must not treat that as an error state.

This only works if the gaps are **visible and located**. An illegible span is
marked in place and never silently dropped, never smoothed over by a plausible
guess:

```
Départ de Cascais après un mouillage [illisible:2mots] Plan Meso et CD Rock
```

A guess that reads well is worse than a marked hole, because nothing downstream
can tell it from a real reading — and on a document nobody can re-derive, a
confident invention is permanent.

**A marked gap is a work item.** It is what the stage-3 app will list beside the
page image for a person to fill from the page or from memory, and it is why
`pages` is an entity: the app needs to show *this* page next to *these* gaps.

## Dating photographs

The point of stage 1. A proposal, never a silent write.

Input: a photo with no real capture date, its album, and its position in the
album's file ordering.

1. **Bracket.** Map the album to a window of `log_entries` — via a place name in
   the album (`Lisboa`, `Madere`, `CapVert`, `transat`) matched against
   `remark`, or via an explicit human `dating` annotation on any photo in it.
2. **Order.** Within the album, keep the existing file order. It is the scan
   order, which for a roll of film is the shooting order.
3. **Distribute.** Spread the album's photos across the window, anchored on any
   photo already dated by hand.
4. **Position.** Interpolate between the two surrounding fixes, linearly in
   time. A boat under sail moves slowly and predictably enough for this to be
   worth more than nothing — and the error is bounded by the gap between fixes,
   which the proposal reports.

Every proposal is written with its evidence:

```jsonc
{ "photoId": 12345, "date": "1999-08-05", "dateSource": "logbook-bracket",
  "latitude": 39.23, "longitude": -9.39, "positionSource": "logbook-interpolated",
  "evidence": ["log_1999-08-05_0700", "log_1999-08-05_1500"],
  "spanHours": 8, "confidence": "proposed" }
```

**Nothing is written into `mcp-index.db`.** Proposals live in their own table and
reach the photo index the way the content store does — read at build time,
through a read-only handle. A rebuild must never destroy them, and a bad
inference must never become indistinguishable from an EXIF fact.

`dateSource` gains values that say where a date came from: `logbook-bracket`,
`logbook-interpolated`, `manual`. The existing honest vocabulary
(`folder-sequence`, `folder-month-assumed`) is the precedent.

## Commands

From `packages/documents/`:

```
npm run ingest-web                # HTML and Word narratives -> documents.db
npm run transcribe                # vision pass over the scans; resumable by page
npm run transcribe -- --page 17   # redo one page after a correction
npm run parse-log                 # ruled table -> log_entries
```

From `packages/dating/`:

```
npm run propose-dates             # bracket, order, distribute, interpolate
npm run apply-annotations         # project data/annotations/*.jsonl over the derived stores
```

`apply-annotations` runs last and always. It is what makes the hand-authored
layer authoritative: the derived stores can be rebuilt from scratch at any time,
and the annotations are re-applied on top.

## Constraints

- TypeScript strict, no `any` outside external untyped data.
- Tests colocated (`foo.ts` → `foo.test.ts`), Vitest.
- Nothing writes to `originals/`, to any Lightroom catalog, or to
  `work/mcp-content.db`.
- `work/` is derived and rebuildable. `data/annotations/` is not, and is the one
  directory whose loss cannot be repaired.
- Scans and the site dump stay out of git.

## Out of scope for stage 1

Named so the model above does not quietly assume them:

- **Stage 2** — the link graph joining photos, passages, people, places and
  events; and the four annotation kinds as a working editing surface.
- **Stage 3** — hierarchical projects (`/Bande_Dessinee/1999-DepartDeLisbonne`),
  smart selection, and the web app. Local, reachable remotely over a private
  tunnel. Voice input is system dictation into a text field — no audio pipeline.

  **Requested for stage 3, recorded here so stage 1 does not make it hard.**
  A project such as `/BandeDessinee/ArriveeAMadere` will associate a handful of
  logbook or *Ma vie* pages. While editing it, the app must be able to:

  1. **display those pages** as images, beside the transcribed text;
  2. let a person **type in what the transcription could not read**, working from
     the page on screen;
  3. let them **add what the page prompted but never contained** — a memory.

  Stage 1 owes stage 3 exactly three things for this, and they are already in the
  schema above rather than retrofitted later:

  - `pages` is an **entity with a stable id**, so a project can reference one and
    an annotation can attach to one;
  - `pages.imagePath` is an **addressable file**, not a blob inside a PDF the app
    would have to re-render, with `region` and `rotation` carrying the spread and
    orientation the scans actually have;
  - illegible spans are **marked in place**, so the app has a list of gaps to
    offer rather than asking someone to re-read a whole page to find them.

  Nothing else about the app is decided here.
- **Stage 4** — generation. Image-to-image from the real photographs, because
  text-to-image will not reproduce these faces.
- **DocTechnique** — appliance manuals. Reuses ingestion and nothing else: no
  people, no dates, no projects, no generation. Buildable at any time.

Stage 3's smart selection wants search by image content, which is
`content_index_spec.md`'s **stage B — embeddings**, deliberately parked. Stage 3
is what will decide whether to unpark it.

## Open questions

- ~~Where do the scanned PDFs live?~~ **Answered 2026-08-26: `docs/journal de
  bord/FunFun-j de bord.pdf` (18.9 MB) and `docs/ma vie/FunFun ma vie.pdf`
  (31.5 MB), and they are final — no rescan is coming.** Their sha256 match the
  hashes `documents.db` recorded, so the 155 extracted page images are current.

  `pdfpages` renders each page at the **embedded scan's native resolution**, not
  a chosen DPI, so the images carry every pixel the scanner produced and no
  more: logbook ~830×1282, *Ma vie* ~1018×1435. Both sit below the API's
  1568 px cap, so nothing is downscaled in transit and re-extracting at a higher
  DPI would only upscale. **Transcription accuracy is bounded by the scan, not
  by the model** — which is what the illegible marking and the plausibility
  check exist to absorb.

  Still open, and not a spec question: both directories are gitignored and no
  copy of either PDF was found on the external volume. The originals are
  irreplaceable.
- Which vision model, and does the ruled table need a different one from the
  prose? Decidable only by running both on a real page. The sampled pages are
  enough to try it.
None outstanding.

Answered since the first draft:

- **Page images live in `docs/pages/<document>/pNNN.jpg`**, one per PDF page, at
  the scan's native resolution, beside a `pages.json` manifest. Produced by
  `packages/documents/tools/bin/pdfpages`. They are gitignored: derived from the
  scans, rebuilt by one command, and ~45 MB at full corpus size.

  Native resolution, not higher — these scans hold about 800×1300 pixels per page
  whatever the declared page box says, so rendering larger invents nothing. The
  scale is computed per page from the embedded image against the media box,
  because the box varies from 156×241 to 612×1008 points within one document
  while the pixels do not.

  Rendering goes through an explicit `CGContext` of a known pixel size, never
  `NSImage.lockFocus()`: lockFocus renders at the screen's backing scale, which
  on a Retina display silently produced every image at twice the requested size
  — double the bytes, no extra detail, and a manifest that disagreed with the
  files it described.

- *Ma vie* is Ghislaine's parallel diary of the same voyage, not a wider life
  story — a second witness, dated to the day.
- **No re-scanning.** The logbook's spread is one unit: the free notes above are
  about the period the ruled table below covers. Re-scanning the coordinate pages
  alone would break that. And the test above shows the resolution is sufficient —
  26 fixes read cleanly off page 24 and all 26 pass the plausibility check.
- **155 pages in total** — 52 logbook, 103 *Ma vie* — measured on the full
  scans delivered 2026-08-25, against an estimate of "under 150". Every decision
  resting on "small enough to transcribe in one go and review by hand" holds.
- The logbook's coverage is now known exactly: **8 July 1998 to June 2002**, its
  last page recording the sale of the boat at Fort Lauderdale. That is precisely
  the span of the 1 601 photographs above, so every undated one falls inside it.
