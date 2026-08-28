# adobe_mcp

Two-phase project around a personal Adobe Lightroom photo library.

- **Phase 1** — get every photo out of the Lightroom cloud library and into a
  local Lightroom Classic catalog on an external drive, preserving the cloud's
  two-level album hierarchy on disk and every piece of metadata.
- **Phase 2** — an MCP server exposing those photos and their metadata to a
  model. **On hold** until Phase 1 is running.

Docs and code are written in English. Conversation is French.

## Repository layout

```
CLAUDE.md            this file — project context, kept current
.claude/skills/      project skills — `sqlite` maps the four stores and their joins
mcp_spec.md          MCP server specification
frontend_spec.md     the interface over the proposals and the doubts — not started
docs/sqlite.md       the four derived stores, what each table holds — keep current
content_index_spec.md  visual content layer specification
packages/
  photo-index/       phases 2-3 — the photo index and its MCP server
  documents/         phase 4 — the written record
  dating/            phase 4 — dates and positions for undated photos
  review/            phase 4 — the interface over the proposals and the doubts
extractor/           phase 1 tooling (TypeScript), feature-complete
data/annotations/    hand-authored facts, JSONL, the one irreplaceable directory
docs/                specs, plans, scans (gitignored), page images (gitignored)
```

Packages hold code only. Documentation lives in `docs/` and in the `*_spec.md`
files at the root.

## Verified environment

Measured on 2026-08-23, not assumed. Re-measure before trusting.

| Fact | Value |
|---|---|
| Lightroom installed | Adobe Lightroom (cloud) **9.5** at `/Applications/Adobe Lightroom CC/` |
| Lightroom Classic | not installed yet |
| Cloud catalog | `~/Pictures/Lightroom Library.lrlibrary/78a4fe90b30e4a6fb1ee85c59b0c8d61/` — 6.5 GB (catalog, previews, faces) |
| Cloud **originals** | `/Volumes/OWC Envoy Ultra/Pictures/lightroom/cache/Lightroom CC/78a4fe90b30e4a6fb1ee85c59b0c8d61/originals` — 144 GB, 42 234 files |
| Internal disk free | 68 GiB of 926 GiB |
| Target volume | `/Volumes/OWC Envoy Ultra` — APFS, 733 GiB free |
| Target root | `/Volumes/OWC Envoy Ultra/Pictures/lightroom` (holds `cache/` already) |
| exiftool | 13.55 |
| Raw decode | `sips` decodes **CR2, ORF and DNG natively** (ImageIO), 16-bit RGB sRGB, ~0.3 s for 12 MP. The `UNSUPPORTED` set in `mcp/src/tools/image.ts` is wrong and blocks 766 photos for nothing. |
| Pre-decoded raw | `work/raw-decoded/` — 766 lossless 16-bit PNG mirroring the relative path under `originals/`, 43 GB, decoded 2026-08-24, 0 failures |

The originals were relocated to the external volume on 2026-08-23 by changing
Lightroom's Local Storage preference. **Source and export target now sit on the
same APFS volume**, so the export can use copy-on-write clones (`cp -c`,
`clonefile`) instead of real copies — near-zero bytes, near-instant, and the two
files diverge on write so metadata embedding never touches Lightroom's cache.

## The cloud catalog (`Managed Catalog.mcat`)

Reverse-engineered; Adobe documents none of this. Treat as **read-only** and
re-verify after any Lightroom update.

- SQLite, 1.6 GB, but a **document store**, not a relational schema:
  `docs` / `revs` / `labels` / `localDocs` / `schemaVersion`.
- `docs(fullDocId, winningRevSequence, type, subtype, deleted)` joins to
  `revs(sequence, content)`. The live document is the rev whose `sequence`
  equals the doc's `winningRevSequence`.
- `revs.content` is **MessagePack**. SQLite reports it under TEXT storage
  class, so drivers hand back a mangled string. Read it as
  `hex(r.content)` and rebuild with `Buffer.from(hex, 'hex')` before decoding.
- `fullDocId` is namespaced; the usable id is the segment after the last `/`.

Document census (`deleted = 0`):

| type / subtype | count |
|---|---|
| `asset/image` | 42 825 |
| `asset/video` | 40 |
| `asset/person` | 8 726 |
| `album/collection` | 682 |
| `album/collection_set` | 32 |
| `album/topic` | 15 |
| `album_asset` | 89 047 |
| `version/edit` | 1 124 |
| `stack_asset` | 432 |

### Asset documents

Fields present on `asset/image`, with the number of assets carrying each:

`captureDate` 42 825 · `xmp` 42 825 · `importSource` 42 825 · `develop` 42 825 ·
`aesthetics` 42 514 · `autoTags` 29 127 · `ratings` 23 338 · `reviews` 22 500 ·
`location` 18 308

`xmp` namespaces: `tiff` 42 825 · `xmp` 37 148 · `exif` 35 394 ·
`photoshop` 34 981 · `dng` 32 358 · `aux` 24 493 · `mwg-rs` 16 036 (face
regions) · `dc` 14 013 (keywords/title) · `iptcCore` 632.

`location` is already reverse-geocoded by Adobe — it carries `city`, `state`,
`country`, `isoCountryCode`, `sublocation` alongside lat/long/altitude.
`develop.xmpCameraRaw` holds the complete `crs:` XMP block. The cache stores
**unedited originals only** — the edited look lives in these develop settings and
is re-rendered by whatever application reads them.

### People — the linkage spans two files

Getting a name onto a face takes **three hops across two SQLite files**, and the
obvious one-hop guess silently yields zero names for all 32 723 regions:

1. `asset.xmp['mwg-rs'].Regions.RegionList` is keyed by **face id** — not person id.
2. `Managed Catalog.wfindex`, a second SQLite file beside the catalog, has
   `faces(docId, faceId, assetId, personId, x_axis, y_axis, width, height)`.
3. `personId` joins to an `asset/person` document in the main catalog, whose `name`
   is set for 396 of 8 686 clusters.

Region keys match no field of any person document — not `id`, not `primary`, not
`cover.id`. Skipping `wfindex` is not a partial answer, it is no answer.

Yield: **13 619 named faces over 9 729 photos, 351 distinct people.** The rest are
anonymous clusters, worth nothing in Lightroom Classic's People view.

`wfindex` holds more than faces: `keywords`, `ratings`, `reviews`, `albums`, and
`localStatusAndOzStatus(hasLocalOriginal, needsOriginalDownload, …)` — the
authoritative answer to which originals are actually on disk.

### Original file paths

Originals live at `<local storage root>/originals/YYYY/YYYY-MM-DD/<importSource.fileName>`,
where the local storage root follows Lightroom's Local Storage preference and is
currently on the external volume (see above). `YYYY-MM-DD` is the date part of
`captureDate` in its **stored offset** — do not convert to UTC. The rule resolves 42 762 of 42 825 assets (99.85 %). The 63
misses are assets not yet downloaded from the cloud.

`previews/` and `proxies/` are content-addressed (`previews/<2 chars>/<hash>`)
with no readable names and no extension.

### Album hierarchy

Exactly two levels, matching the cloud UI: `collection_set` (folder) contains
`collection` (album). Parent link is `doc.parent.id`.

- 32 sets: 30 at root, 2 nested inside another set.
- 682 albums: 659 with a parent, 23 at root, 36 sitting two sets deep.
- Membership is many-to-many: 29 749 assets belong to 2+ albums (max 4),
  8 393 to exactly one, 4 723 to none.
- The root albums are catch-alls that would swamp any folder layout:
  `all pics` 22 920, `2 August 2022 21:25` 21 579, `Nico Iphone` 10 237,
  `Nico Ipad` 5 373.
- Only `topic` and `cluster` albums are Lightroom-generated. **`hideInOrganize`
  and `story` are not** — the first means "hidden from the Organize view", the
  second means "a web gallery is configured", and a person sets both on their own
  albums. Treating them as generated drops 23 878 memberships along with albums
  named `1970 -> 1979` and `Importants`.

## The two voyages, and who was aboard

Told by Nicolas on 2026-08-26. Nothing in the catalog or the logbook states it,
and the dating work needs it: an album belongs to a voyage, a voyage to a boat,
and a boat to a crew — which is also what makes a face plausible in a photo.

| Period | Where | Boat | Aboard |
|---|---|---|---|
| 1998 | Day sails around Lisbon, before the departure | Funiculi Funicula | the family |
| 1999 → 2002 | Portugal → Fort Lauderdale | Funiculi Funicula | Nicolas, Ghislaine, Hugo, Gaëtan |
| 2002 → 2003 | A year ashore in Fort Lauderdale, the children at school | — | the family |
| 2003 | Canada, around Sorel | — | — |
| 2003 → 2004 | Florida → Portugal | **Funfun2** | Nicolas, Hugo, Michel (a Canadian friend) |
| from 2004 | Portugal | Funfun2 | Nicolas, Ghislaine, Hugo |

Two things follow. **Gaëtan is aboard for the first voyage and not the second;
Michel only for the second** — so a face is evidence about a date, and a date is
evidence about a face. And **the logbook in `docs/journal de bord` is Funiculi
Funicula's**: its entries run 9 July 1998 to 24 December 2002 and stop there,
which is why no album after 2002 brackets against it. The 2003-2004 crossing is
in the web galleries (`web/2003/*`), not in that book.

## An album is dated from where the boat was, not from what the page called it

Implemented 2026-08-28, which is what the section below had been arguing for
since the 26th while the code still matched text. `packages/dating/src/places.ts`
holds a gazetteer — 31 places, each a name, the forms an album writes it in, and
a bounding box. `windowForAlbum` looks up the album's places, asks `visitsInBox`
which stays the logbook's own positions record inside those boxes in the album's
year, and brackets on those.

It is **world knowledge, written down on purpose**, and it is the only such
table in the project: the boxes say where Sainte-Lucie is, the logbook alone
says when the boat was there. Nothing derives it from the data, and nothing should.

Four rules decide the verdict, and each earned its place on a real album:

- **Three fixes inside the box is a stay.** Not a count of days — eleven fixes
  across the Caicos bank on 14 March 2002 are one day and the whole album. Two
  fixes at Sainte-Lucie in August, against five in July, are the boat going by,
  and letting them stand as a rival stay turns an album that brackets cleanly
  into a question nobody needs to answer.
- **Every named place must pin down exactly one stay.** `2002-01 Venezuela -
  Martinique` has a Venezuelan stay and a single Martinique fix; bracketing on
  the half that answered would date the album to a stay that is not the crossing
  it is named for. Refused as `not-a-stay`.
- **A passage spans both boxes.** `2002-05-BVI - Turk and Caicos` runs from the
  first BVI fix to the last Caicos one, tighter than either box alone.
- **More than one stay is a question, not a failure.** It comes back as
  `several-visits` carrying the candidates, and a person answers it.

Measured on the reorganised hierarchy: **68 proposals, 484 in doubt**, of which
242 arrive with their options. Text matching gave 56 and 495, and dated
`2000-09-Union-les Grenadines` to 2-4 July when the positions say 22 July to
11 August.

**Nicolas then dated 728 photographs by hand through the review interface, on
2026-08-28, leaving 30.** So the figures above are what the machine reaches on
its own, and are worth keeping for that reason; the store now holds 521
proposals, every one of them `manual`, and the only album still undated is
`2000-2001/2000` — the bare-year pile.

A hand dating replaces the window rather than narrowing it: the album lands on
one day instead of spreading across the stay, and only 37 photographs still
carry an interpolated position. That is the trade he chose, twice knowingly —
`2000-06 BVI` reads 10 June against 25 positions putting the boat in the British
Virgins from 21 February to 8 April, and it stands.

`place-not-on-track` is the verdict for the Maldives and for `voyage en france
et Portugal`: the place is named, it is located, and Funiculi Funicula never
sailed into its box. That is a different problem from an album naming nowhere,
and it needs a different person to solve it.

## Choosing a stay, and the annotation that records it

`target.type: 'album'` was added to `data/annotations/` for this. A `dating`
annotation on an album carrying `value: {from, to}` is read by `windowForAlbum`
**before anything is computed and overrules all of it**, the year filter
included — whoever looked at the photographs knows things the album name does
not say, and the pass asked them precisely because it could not tell.

The album is the right target because the ambiguity is the album's. Writing the
same choice onto each of a hundred and ten photographs would repeat it without
adding anything, and would survive the album's membership changing rather less
well.

## The dating store is rebuilt on every pass, and now actually is

`unresolved` held **938 rows against the 495 the pass had just written**, 23 of
them naming albums the reorganised cloud hierarchy no longer had; `proposals`
held 86 against 56. The pass upserted row by row and never deleted what it no
longer reached, so every album that gained a month in its name left its old
doubts standing — and the review interface showed them as work.

`writeVerdicts` in `packages/dating/src/store.ts` empties both tables inside the
write transaction. That is safe only because nothing human lives there: a hand
decision goes to `data/annotations/` and is read back on the next pass. If that
ever stops being true, this function is where it breaks.

`createdAt` was also left at its first value on update, so a row rewritten today
still claimed a date from two passes ago and could not be told from a ghost.

## Dating an album from the logbook

Told by Nicolas on 2026-08-26 and checked against the data the same day. The
first implementation matched an album's name against the logbook's **text**, and
that is the wrong signal.

**The logbook's dates and positions are reliable wherever the date itself parses
coherently.** That is the anchor everything else hangs from. A position does not
care what the page calls the place, and the page calls it many things.

Text matching failed in both directions, on real albums:

| Album | What it matched | Why it is wrong |
|---|---|---|
| `2000-09 Ste Lucie` | `ste` | Marina **Ste** Croix, **Ste** Anne, Ju**ste** au Sud. The album really is Saint Lucia; the window was not. The logbook writes "lucie" **3 times in five years**. |
| `2002-19 Vers Martinique` | `vers` | The French preposition. Matched "au large de Pulmar, **vers** Cubagua", in Venezuela. |
| `2002-24 TCI` | nothing | The logbook writes Turks, Caicos, Provo, Grand Turk. Never TCI. |

The `not-a-stay` floor (three mentions over two days) filters matches that are
**rare**. It does nothing about matches that are frequent and wrong, which is
what remains.

Searching a bounding box instead — 13.65-14.15 N / 61.15-60.80 W — returns Roches
Bay, Rodney Bay and Marigot: Saint Lucia, June to August 2000, whatever the
spelling on the page.

### The album prefix is not a chronological rank

Confirmed against positions for the 2000 Caribbean season:

| Order on the water | Album | Prefix | Positions say |
|---|---|---|---|
| 1 | Guadeloupe | `2000-07` | 11-15 May |
| 2 | Ste Lucie | `2000-09` | 11-17 July, Rodney Bay |
| 3 | les Grenadines | — | 22 July Bequia → 1 Aug Mayreau |
| 4 | Union | `2000-08` | 4 Aug Clifton → 11 Aug Carriacou |

`placeTermsFor` already drops the prefix as evidence. This is why: it is neither
a month nor a rank. Ordering, when it is needed, comes from the positions.

### The date in an album's name is not evidence

Told by Nicolas on 2026-08-27, while reorganising the cloud hierarchy for
1998-2004. The second level is now `aaaa-mm-place or comment`, and **those
months were never reconciled with the documents. They can be months out, and the
year with them** — the reorganisation renamed
`2001-11-Venezuela-Merida` to `2000-12-viree au Venezuela-3mois`.

**Where the two disagree, `ma vie` and the logbook win.** They were written on
the day; an album name is a label put on a folder years later.

This is not what the index currently believes. `toPhotoRecord` takes the album
name's year and month FIRST and falls back to the capture date only when the
name has none, which is right for a folder called `2015-12-30 zoo` and wrong for
every album of the voyage. The place in the name stays valuable — it is what
brackets an album against the logbook — but the figures in front of it are a
guess that looks like a reading.

### A year-level album is an unsorted pile

`2000-2001/2000`, `2000-2001/2001`, `2002/2002`, `2003-toCheck/2003` — 81 photos.
When an album's leaf is bare year, its photos are the ones that were never
filed into the right sub-album. Not a place, not a stay: a heap that needs eyes,
and it should be marked to verify rather than bracketed.

### The date seed was a ratchet — fixed 2026-08-26

45 entries carried 2002-12-24, drawn from **seven different pages** (p027 through
p050), a day written on none of them. `dateFromEarlierPages` returned
`MAX(date)` over every earlier page of the document rather than the day the
sheet before ended on. Page 27 holds a December 2002 cell among rows that are
otherwise January; page 29 opens with times alone and inherited it; page 29 then
became the maximum for page 34, and so on down the book. The maximum could only
ever move forward. Reading the **last row of the nearest earlier page with
entries** lets a wrong date fall out again on the next sheet that writes its own.

After the fix and `npm run reparse` — free, the replies were already paid for —
the bucket is 45 → 1, with 1 012 entries and 543 positions unchanged. Pages
recovered their real spans: p034 now covers five days, p049 **all 19 rows on
2002-03-13**, which is the Turks and Caicos passage in **March 2002**, exactly
where its `21-3` marker put it.

### The day at the end of the remark — read since 2026-08-26

On ten pages the Date cell holds only a clock and the day is at the far right of
the remark: `Depart Cubagua -   18-6`, `Départ Coche  22/8`, `le 15-7`. Not
reading it collapsed two fifths of the book — 399 entries on 26 dates carrying
ten or more.

**A dash or a slash, never a point.** The book writes clock times and readings
with a point, and every dot-joined pair at the end of a remark is one of those:
`écouté à 6.15`, `après 7.1 FR. 5.8`, `12.40 : 14.10 41.00`. Every dash or slash
pair is a day — 35 across the book, no exception either way. The separator is
the whole guard.

Only a marker at the very end is read. `Hugo nauséeux 21-3 et vomissements`
carries a real day and is left alone, because reading it means trusting any
dash-joined pair in free prose.

After reparse: the ten-or-more buckets fall from 399 entries to 326, and the
pages recover their days — p043 runs 26 July to 21 August over six of them, p040
three, p049 two where it had one.

### One digit is not a year for a whole page

Told by Nicolas on 2026-08-26: **the Atlantic landfall at Guadeloupe is December
1999**, not the January 2002 the table said. One cell of page 27 reads `4/1/2`.
`expandYear` turned that `2` into 2002, `pageYear` adopted it because 2002 is
inside the voyage, and all nineteen entries of the sheet went with it — a page
spanning 354 days.

Page 52 writes 2 June 2002 as `2-6-2` and means it, so a single digit cannot
simply be refused. The rule that separates the two: **one digit may confirm the
year of the page it is written on; it may not set it, and it may not overrule
it.** `pageYear` now ignores a one-digit year outright, and `parseLogDate` keeps
the day and the month and takes the year from the page. Page 52 still reads
2002-05-29 to 2002-06-02; page 27 is out of 2002.

**Page 27 — read the scan, 2026-08-27. The cells are misread; the page order is
fine.** The sheet is chronological, 19 to 24 December 1999. Two cramped cells
defeated the transcription, and the stored reply shows it plainly:

| row | model returned | is |
|---|---|---|
| 4 | `14/1 2.35` | `20/12` — 20 December 1999 |
| 15 | `4/1/2` | `21/12` — 21 December 1999 |

The parser is innocent: `14/1` genuinely says January, and `4/1/2` is the
one-digit year the rule above rightly refuses. Three things fix the reading —
the positions run continuously 59.33 W to 61.15 W ending `Terre ! vue par Hugo`
then `Arrivée à Marie-Galante`; the run is bracketed by a legible `19/12` above
and `21/12` below; and the margin reads `Joyeux Noël à Marie-Galante`.

**Re-transcribing will not fix it.** The scan is 826 px and those two cells are
unreadable at that resolution — the glyphs cannot be resolved by eye either. It
needs a hand correction, and `data/annotations/` has nowhere to put one yet:
`readAnnotations` is called by `packages/dating/src/cli.ts` and by the review
server, and only `kind: dating` on `target.type: photo` is honoured. An
annotation naming a `log_entry` would be read and silently ignored.

**A page may cross New Year — page 28 does.** It opens 30 December and closes
three weeks into January, so `pageYear` read 2000 off `5/1/00` and stamped it on
the December rows too: 361 days. `rollPageYear` rolls a December head back when
a date steps backwards across a December-to-January boundary, and **withdraws
the roll unless it leaves the whole page non-decreasing** — page 27 steps back
across the same boundary and is not a rollover. Page 28 now runs 30 December
1999 to 20 January 2000, and the wide pages are 21 → 20.

**A bare dot day/month does occur, and the rule above still holds.** Ruling R23
was checked against the whole corpus on 2026-08-27, not just the sample that set
it: 26 cells read `d.10`, `d.11` or `d.12`, the shape that is a day/month and a
clock time at once. Read as dates they jump 43, 50, 273, −48, −65 days from the
row above. **24 of the 26 are genuinely times.** The two that are not are
`p037` rows 20 and 21 — `3.10` and `4.10`, four and five days after a `29.9`
that parses as a date on the same sheet, on a page that writes `11.8`, `13.8`
and `29.9`. Two cells, not a class.

**20 pages still span more than 30 days** — a single Date cell with a wrong
month or year on an otherwise coherent page. A page that genuinely covers six
weeks is fine and expected — page 43 runs 26 July to 21 August — so the count is
a smell, not a defect list.

1999-12-05 carries 47 entries and that one looks real: two consecutive pages of
the Atlantic crossing, half-hourly fixes.

### Positions — 543 read, 654 after the rescan, 711 after the separator families

Told by Nicolas on 2026-08-26: the Position column often ended up in
`placeName` because no hemisphere letter was written beside the figures, and a
position has to be coherent with the ones before and after it. Both turned out
to be true, and asking the table for its own extremes found more.

**Three silent misreadings**, all in positions that were already stored:

| Fault | Cell | Was read | Is |
|---|---|---|---|
| fraction of a minute limited to one digit | `38.50.46N` | 50.77 N | 38.84 N |
| degrees never bounded | `1556.5N` | 556.08 N | 15.94 N |
| `W` transcribed as `N` | `17.32N 62.23.9N` | 62.40 **E** | 62.40 W |

Six cells were written with two decimals and four of them landed inside the
voyage's own bounding box — `39.13.58N` read as 13.97 N put a Portuguese
anchorage in the Caribbean, and nothing downstream could have told.

**The pair scanner carries its own copy of the pattern.** Fixing
`parseDegreesMinutes` alone changed nothing in the data: the scanner still cut a
well-formed `50.46N` out of `38.50.46N`. The two patterns move together or not
at all.

**A missing letter is read as north and west.** Of the positions that carry
letters, none is south and none is east — Portugal to the Caribbean and back,
never out of the western Atlantic. Reading the letterless cells that way put all
of them inside 5-50 N / 85-0 W, not one outside.

**A fix that cannot be reached from the one before it and cannot reach the one
after it is withdrawn**, by `dropOutlierFixes` at the end of `reparse`. One
impossible leg has two possible authors and `checkRun` rightly refuses to
choose; two impossible legs have one term in common. The row and the cell text
stay — only the reading is taken back, into `placeName`, so a better parser can
try again. Endpoints are never judged: they have one leg, and one leg is a pair.

Net: **654 positions against 543**, none outside the voyage box, extremes
10.05-42.53 N and 80.10-1.57 W.

**Two more families read, 2026-08-27 — 711 positions.** Of the 97 cells that
still held figures nobody had read, 58 came back:

- **The separator between degrees and minutes is simply not there** — 47 cells.
  `1505N`, `1556.5N`, `1602N 61.15W`, six in a row on page 24. `TOKEN` required a
  separator, so the cell yielded one figure group instead of two and was filed as
  a place name. Bounding the degrees had rejected the wrong reading of `1556.5N`
  without ever producing the right one.
- **A second field of 60 or more is not minutes** — 11 cells, written in decimal
  degrees. Page 49 `21.50N 72.91W` on the Caicos bank, page 43 `10.48N 64.69W`
  off Venezuela, page 16 `27.46.9N 15.86` off Gran Canaria.

**The proof is per group, never per cell.** Page 16 writes a latitude in degrees
and minutes beside a longitude that cannot be. And a group that proves nothing
stays degrees and minutes: letting it inherit its sibling's decimal reading put
`Arrivée Mochima` at 10.21 N when Mochima is 10.35, and `ARRIVEE A COCHE` at
10.48 when Coche is 10.78. **The place written on the same row is what caught
it** — both are exact as degrees and minutes. Checking a fix against the name
beside it belongs next to checking it against its neighbours.

`dropOutlierFixes` withdrew four of the new readings as unreachable (7 -> 11),
which is the guard doing its job on figures like `18.77 164.43`.

**A residue worth the scan.** The decimal longitudes land 20 to 50 miles west of
the place their own row names — Mochima −64.70 against −64.36, Coche −64.69
against −63.90. The latitudes are exact, so the second field of those cells is
more likely a misread digit than a decimal. The reading is kept because it is
what the page says; it is not confirmed.

**39 cells still unread**: a dash or a slash between latitude and longitude
(`18.03 - 63.11`, `2534.9/79.17.0W`), a pair split across two rows (`10.41 N`
then `61.54 W`), `41°11'290"`, a hemisphere letter that is wrong rather than
missing (`1553.3 61.34S`), and two the scan left as `[illisible]`.

### `Ma vie` — every page carries a span now

Told by Nicolas on 2026-08-26. The 103 pages of `docs/ma vie` had no span at
all: `refreshPageSpan` fills `pages.startAt`/`endAt` from `log_entries`, and a
narrative has none. What it has is a day written into the prose, which the
transcription had already lifted into `passages.dateFrom` — 677 of its 798
passages carry one.

`refreshProseSpans` in `packages/documents/src/spans.ts`, run at the end of
`reparse`:

- **A page starts where the page before it ended.** The narrative does not
  restart at the sheet. A page's own earliest date is only the first day it
  happens to mention; the first page is the only one where the two coincide.
- **A page that names no day takes the day before as both ends**, marked
  `carried` in the new `pages.spanSource` column. 22 of the 103 name none. A
  carried day is an inference and must not look like a reading — the other 81
  are marked `passages`, and `refreshPageSpan` marks the logbook's `entries`.
- A page with nothing before it and no day of its own keeps a null span.

Result: 103 of 103 pages spanned, **1999-08-04 → 1999-11-18**, not one page
whose start is past its end. The book's dated part is the Atlantic departure,
three and a half months of it.

The pass is chosen **per document, not per page**. Asking whether *this page*
has log entries swept in the logbook's own prose-only sheets and rewrote their
spans from passages, throwing away the fixes beside them. The web documents have
no pages at all, so they were never in reach.

### Ghislaine alone at St Martin

Told by Nicolas, and it is the counter-example to reading an album as one crew
in one place. While the boat sailed the British Virgins to the Bahamas with
Nicolas, Hugo and Gaëtan aboard — the TCI passage above — Ghislaine spent some
days at St Martin on her own. `2002-23 Gigi St Martin` is that stay, and it is
contemporaneous with `2002-24 TCI`, not with the family's own St Martin stay in
`2002-20` (23 February → 11 March 2002), which is where text matching put it.

## Trashing the stale folders needs a check afterwards, not just before

`apply` builds the new tree beside the old one, so a renamed album exists twice
and the old copies have to go. On 2026-08-28 that purge took
`2000-2001/2000` with it — **30 photographs the current manifest still listed,
`status: done`, the only copies on disk.** They were recovered whole from
`/Volumes/OWC Envoy Ultra/.Trashes/501/2000`, which is the only reason this is a
note and not a loss.

The trash list was computed by diffing the old manifest's folders against the
new one's. That is the right idea and it is not enough: a leaf name like `2000`
occurs under more than one parent, and an album can be both renamed and kept.

**The guard is to ask the manifest, after trashing, whether anything it expects
is gone:**

```bash
node -e "
const fs=require('fs'), readline=require('readline');
const M='/Volumes/OWC Envoy Ultra/Pictures/lightroom/manifests/export.jsonl';
const rl=readline.createInterface({input:fs.createReadStream(M)});
let missing=0,total=0;
rl.on('line',l=>{ if(!l.trim())return; const r=JSON.parse(l);
  if(!r.targetPath)return; total++; if(!fs.existsSync(r.targetPath)) missing++; });
rl.on('close',()=>console.log(total,'expected,',missing,'missing'));
"
```

**62 is the expected figure**, not zero: those carry `status: skipped-missing` in
`progress.jsonl` — originals the cloud has never downloaded, under
`_root/Nico Iphone` (60) and `_root/all pics` (2). Anything above that, cross it
against `progress.jsonl`: a missing file whose status is `done` was exported and
then destroyed, and it is in the volume's trash until that is emptied.

Note also that `progress.jsonl`'s `bytes` is the **source** size, before metadata
embedding. It is not a checksum for the exported file and cannot verify one —
392 of 400 untouched files differ from it. To check a restored file, decode it.

## Backups — the one thing that costs money to lose

`work/documents.db` holds `page_replies`: 205 model readings of the 155 scanned
pages, **$12 of API and two hours**. Nothing else in the project is both absent
from git and impossible to recreate — `log_entries` and `passages` come back from
those replies with `npm run reparse`, the photo index from the catalogs, the
dating proposals from both. The scans and the cuvillier.net dump live in the
cloud and are not copied here.

`tools/backup-sources.sh` snapshots it into
`/Users/nico/projects/adobe_mcp.backup/<YYYY-MM-DD_HHMMSS>/work/`, keeping the
**five most recent** — 1.2 MB each. It runs from `tools/git-hooks/pre-push`, so
**every push takes a snapshot first**; enable on a fresh clone with `git config
core.hooksPath tools/git-hooks`. A failed backup reports and lets the push
through rather than standing between the work and the remote.

The copy goes through SQLite's `.backup`, not `cp`: a live WAL database copied
byte for byte cannot be trusted. Pruning uses `trash`, since this project forbids
`rm -rf`.

Same disk as the repository, so this covers an accidental delete or a bad edit,
not a drive failing.

## Conventions

- TypeScript strict, no `any` outside external untyped data.
- Tests colocated (`foo.ts` → `foo.test.ts`), Vitest.
- Never write to the Lightroom cloud bundle. Snapshot the catalog, read the copy.
- Never run the extractor while Adobe Lightroom is open.

## Keeping this file current

Update on every phase transition and whenever a measured number above stops
being true. Numbers here carry a measurement date; stale numbers are worse than
no numbers.

**A schema change updates `docs/sqlite.md` in the same commit.** A new table, a
new column a reader would look for, a table that stops being written — all of
them. The `sqlite` skill in `.claude/skills/` repeats the column lists for
querying and moves with it. A map that lags the thing it maps is worse than no
map, because it is trusted.

## Status

- Phase 1 — **export done, 2026-08-23.** 42 910 photos exported, 3 failed, 62
  skipped; 141 GB, 679 folders, 12 minutes. Verified: every expected file present,
  folder tree matching `albums.json`, no source altered. Awaiting the Lightroom
  Classic import — **done**: 42 836 of 42 910 photos, 679/679 folders, keyword
  hierarchies intact. 151 photos absent by path (54 real duplicates, 97 to recover
  with `Library > Synchronize Folder`).

  **Re-exported 2026-08-28** after Nicolas reorganised the 1998-2004 hierarchy in
  Lightroom CC. 4 571 photos changed album — 3 011 pure renames, 653 from albums
  split, 907 into albums merged. `plan` → `apply` (4 576 of 4 579) → 119 stale
  folders trashed → Classic catalog rebuilt from scratch (*New Catalog*, *Import*
  in **Add** mode). Classic now sees **42 841 photos**; the index carries the new
  album paths and 5 068 photographs with a rating. The order is not optional:
  the hierarchy descends CC → disk → Classic, and Classic never reads CC itself.
  - `phase_1/extractor`, 99 tests. `npm run plan` writes manifests,
    `npm run sample [limit] [folder]` validates one folder, `npm run apply`
    executes (resumable, `--retry-failed`).
- Phase 2 (MCP) — **implemented** in `mcp/` (64 tests). `npm run build-index` builds
  the derived SQLite index (91 MB, 42 913 photos); the server runs over stdio and is
  registered in `.mcp.json`. Specified in `mcp_spec.md`. It reads the cloud
  catalog, the face index and the Classic catalog together, joined on file path
  through `manifests/export.jsonl`.
- Phase 3 (content index) — **stage A done, 2026-08-25.** `content_index_spec.md`,
  plan in `docs/superpowers/plans/2026-08-24-content-index.md`. OCR, dHash and
  dominant colour live in `work/mcp-content.db` — a store **no build deletes**,
  keyed by `sha256`. `npm run build-content` runs the pass (resumable, `--force`
  recomputes); `build-index` reads the store through a separate read-only handle
  and folds OCR text into `photos_fts`.

  Measured on the full pass: **41 913 of 41 953 distinct `sha256`**; the 40 absent
  are the `.m4v` videos, skipped by design. **7 785 photos carry text (18.6 %)**,
  3 891 carry 25 characters or more (9.3 %) — both above the 120-photo sample's
  forecast of 15 % and 6 %. Language: fr 2 047, en 988, a long tail, and 3 119 left
  `NULL` by a 0.50 confidence floor, because `NLLanguageRecognizer` never says "I
  don't know" — it guesses at 18 % rather than abstain.

  Also in stage A: `find_duplicates` over dHash — **2 284 distance-0 pairs**, of
  which 975 are the same bytes, so 1 309 pairs are what dHash actually adds over a
  checksum: same framing, different file. 5 059 pairs at distance ≤ 3. And
  `get_image` now renders the 766 raw photos it used to refuse.

  Dominant colour is a **mean**, not a palette: 60.6 % of photos have
  max(r,g,b) − min(r,g,b) < 25 and land on grey/white/black. Counts: grey 23 579,
  orange 6 776, blue 4 532, yellow 1 558, cyan 1 499, black 1 198, red 1 022,
  green 1 020, white 636, magenta 93. It answers "the yellow ones" for photos that
  are genuinely dominated by one colour, and says grey for most of a photo library.

  **Stage B — embeddings — deliberately not started.** Its value is only knowable
  after living with stage A.

  The corpus is **immutable** — exported photos are never edited or removed, the
  only change is new photos appearing under `originals/_root/*`. That is what
  makes `sha256` the right key and every derived signal a one-shot.

- Phase 4 (corpus and dating) — **stage 1 done, 2026-08-26.** Specified in
  `docs/superpowers/specs/2026-08-25-corpus-and-dating-design.md`, plan in
  `docs/superpowers/plans/2026-08-25-corpus-and-dating.md`.

  `packages/documents` holds the written record in `work/documents.db`:
  **155 scanned pages transcribed** (logbook 52, `Ma vie` 103) into 968 passages,
  **1 012 logbook entries** over 49 pages with **543 carrying a coordinate**,
  9 July 1998 to 24 December 2002, and **60 web pages / 569 passages** parsed
  locally at no API cost. `page_replies` keeps every model reply verbatim, so a
  parser fix is re-applied with `npm run reparse` and costs nothing.

  `packages/dating` proposes a date and position for the photos of 1998-2003 that
  have neither, in `work/dating.db`, never in `mcp-index.db`. Measured 2026-08-28,
  after box bracketing and Nicolas's own review pass: **521 proposals of 552
  photos, 30 left**. Box bracketing alone reached 68; the rest are hand datings
  read back from `data/annotations/`. The pool itself
  shrank — 1 013 photos to 551 — because the albums Nicolas renamed now carry a
  month and a place where they carried only a year, and the index dates those
  photographs outright instead of sending them to the pass.

  What has no date is recorded, not dropped, in a second table
  `unresolved(photoId, albumPath, reason, candidates, createdAt)` written by the
  same pass. Before the review pass it held 484 — `several-visits` 242,
  `place-not-on-track` 138, `no-place-in-name` 46, `not-a-stay` 46,
  `out-of-logbook-period` 11 — and it now holds 30, all `no-place-in-name`.
  The reason exists only while
  the decision is being taken — an absent proposal reads the same whether the
  album was never reached or the book never named it — so the pass writes it
  down or it is gone. A photo is in exactly one of the two tables: it belongs to
  as many as four albums, and a proposal from any of them outranks a doubt from
  the others, whichever the walk reached last.

  Nothing human goes in `dating.db`; it is derived and rebuilt on every pass. A
  comment written on a doubt belongs in `data/annotations/`, and re-processing
  is `npm run propose-dates` — there is no queue to build.

  What the pass cost, measured: **table $0.084/page** at `effort: medium`
  (against $0.336 at the default, same 30 rows), **prose $0.024/page** on Opus 5.
  Sonnet 5 was measured on both and lost on both — cheaper than Opus at medium
  on nothing, and it misread `durant` as `devant`.

  Five parser faults were found by reading what the first pass actually stored,
  and every one of them was silent: `max_tokens` too small for the thinking, a
  merged `Date Heure` heading, a year written only on a pasted sticker,
  `25.1.9h40` read as the year 2009, and a continuation page with no day on it.
  A page that cannot be dated now fails loudly and stays pending.

  Two parsing traps, both found by reading real pages: positions are
  degrees-and-minutes (`14.43.9N` is 14°43.9′), and **the table's column order
  changes between pages**, so the header is read per page.

  Hand-authored corrections live in `data/annotations/*.jsonl`, tracked in git.
  It is the only irreplaceable directory in the repository.
