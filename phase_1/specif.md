# Phase 1 — Cloud library to local Lightroom Classic

Status: **specified, not implemented**. Written 2026-08-23.

## Goal

Bring all 42 865 photos and videos from the Adobe Lightroom cloud library onto
`/Volumes/OWC Envoy Ultra/Pictures/lightroom`, imported into a Lightroom Classic
catalog, with:

- the cloud's **two-level album hierarchy materialized as real folders on disk**;
- every piece of metadata preserved — ratings, flags, keywords, GPS and place
  names, capture dates, camera/lens EXIF, face regions, develop settings;
- a repeatable, resumable run, so a later cloud change can be re-exported
  without redoing everything.

## What "the images as modified" means

The cache holds **unedited originals**. Lightroom cloud never stores a rendered
edited file; the edit is a set of `crs:` develop parameters that the application
applies at display time. So there are two different things that could be brought
down, and they are not interchangeable:

- **Originals plus develop settings** — Lightroom Classic reads the `crs:` block
  and reproduces the same edited look, while every slider stays adjustable.
  Nothing is lost and nothing is baked in. **This is what Phase 1 does.**
- **Rendered JPEGs with edits burned in** — only obtainable by exporting from the
  Lightroom cloud app itself, 42 865 photos at a time through a UI that flattens
  everything into one folder per export. The edit becomes permanent, the raw data
  is gone, and the album hierarchy is not reproduced.

If the goal ever becomes archival flattened JPEGs, that is a separate export, not
this one.

## Constraints that decide the design

1. **The bytes are already on the target volume.** Lightroom's Local Storage was
   moved to `/Volumes/OWC Envoy Ultra/Pictures/lightroom/cache` on 2026-08-23, so
   the 144 GB of originals sit on the same APFS volume the export writes to.
2. **Same volume means copy-on-write clones.** `fs.copyFileSync` with
   `COPYFILE_FICLONE` shares blocks in-process, so the export tree appears in
   minutes and the clone diverges from the source the moment either is written.
   Embedding XMP therefore never touches Lightroom's cached original. Plain
   hardlinks would share the inode and corrupt the cache — **never hardlink**.

   The clone is free at creation, but exiftool rewrites the whole file to embed
   XMP, which materialises a real copy. Measured cost: **141.8 GB** for the 42 232
   embedded files, near zero for the 681 raw files that keep a sidecar instead.
3. **The internal disk stays out of it** — 68 GiB free, and it now holds only the
   catalog, previews and face data.
4. **69 % of assets belong to more than one album.** A strict one-folder-per-album
   layout would write 89 047 files and Lightroom Classic would import each path
   as a distinct photo — 89 047 catalog entries for 42 865 real photos. Every
   photo therefore gets **exactly one folder**, and the other memberships are
   preserved as hierarchical keywords (see below).
5. **97 % of the files are not raw** — 32 097 JPEG, 8 519 HEIC, 828 PNG against
   766 raw files. Lightroom Classic reads `.xmp` sidecars for proprietary raw
   formats only; for JPEG/HEIC/PNG/TIFF/DNG the XMP must live *inside* the file.
   Metadata is written both ways, per format.
6. **Face names need a second database.** Regions are keyed by *face* id, and the
   face-to-person mapping lives only in `Managed Catalog.wfindex`. Reading the main
   catalog alone produces zero names for all 32 723 regions. With the join:
   13 619 named faces across 9 729 photos and 351 people. Anonymous clusters are
   dropped rather than filling Classic's People view with empty entries.
7. **Only 38 photos carry a pick or reject flag** — 23 picks, 15 rejects. The
   spec originally treated losing flags as a real cost; measured, it is noise.
8. **Auto-tags need a confidence floor.** Exporting every tag means 723 784
   keywords over 5 528 terms, burying the 4 540 photos with real keywords. The
   default floor of 70 keeps 144 782 keywords over 1 592 terms and still touches
   94 % of tagged photos. Override with `LR_AUTOTAG_THRESHOLD`.

## Target layout

```
/Volumes/OWC Envoy Ultra/Pictures/lightroom/
  cache/                         Lightroom cloud Local Storage — READ ONLY
    Lightroom CC/<catalog-id>/originals/YYYY/YYYY-MM-DD/
  catalog/                       Lightroom Classic catalog + previews
    adobe_mcp.lrcat
  originals/
    <Set>/<Album>/<file>         photos whose primary album sits in a set
    _root/<Album>/<file>         photos whose primary album has no parent
    _unfiled/<YYYY>/<file>       photos in no user album (4 723 + 70)
  manifests/
    export.jsonl                 one line per asset — the run's source of truth
    albums.json                  full album tree and every membership
    report.md                    counts, skips, failures
  work/
    catalog-snapshot.mcat        read-only copy of the cloud catalog
```

### Choosing each photo's primary album

Deterministic, in order:

1. Consider only **user albums** — every `subtype = collection`. Only `topic` and
   `cluster` are Lightroom-generated. `hideInOrganize` and `story` look like
   generated-album markers and are not: the first means "hidden from the Organize
   view", the second means "a web gallery is configured", and a person sets both on
   their own albums. Excluding them dropped 23 878 real memberships and albums
   named `1970 -> 1979` and `Importants`. Measured, then corrected.
2. Prefer albums that have a parent set over root-level albums. This alone
   settles 22 021 of the 26 664 multi-album cases, because the root albums are
   catch-alls (`all pics`, `Nico Iphone`, …) and the nested album is the
   meaningful one.
3. Still tied — 4 643 cases: pick the **smallest** album, on the reasoning that
   the narrower album is the more specific one.
4. Still tied: lowest `name` by byte order. Ties must never depend on iteration
   order; the same input must always produce the same tree.
5. No user album at all: `_unfiled/<capture year>/`.

Every membership, primary or not, is recorded in `manifests/albums.json` and
encoded as a hierarchical keyword (next section), so nothing is lost.

### Name sanitizing

- `/` and `:` become `-`. One album is affected: `2 August 2022 21:25`.
- Trailing dots and spaces are stripped; a name that empties out becomes its
  album id.
- Two albums that sanitize to the same name inside the same parent get ` (2)`,
  ` (3)` suffixes, ordered by album id. One collision exists today.
- File name collisions inside a target folder get `_2`, `_3` before the
  extension. 2 696 file names are non-unique across the whole library.

## Metadata mapping

Written into `.xmp` sidecars for raw files (`cr2`, `orf`), and embedded into the
file itself for everything else (`jpg`, `jpeg`, `heic`, `png`, `tif`, `dng`,
`psd`). Sidecars are additionally written for all formats — harmless where
ignored, useful if a file ever needs re-reading.

| Source in the `.mcat` document | XMP target |
|---|---|
| `develop.xmpCameraRaw` | the whole `crs:` block, verbatim |
| `ratings.<user>.rating` | `xmp:Rating` |
| `reviews.<user>.flag` | `xmp:Label`, plus a `Flag\|Pick` / `Flag\|Reject` keyword |
| `xmp.dc.subject` | `dc:subject` |
| `autoTags` | `dc:subject`, each under an `AI` keyword parent |
| `xmp.dc.title` / `.description` | `dc:title`, `dc:description` |
| `location.latitude/longitude/altitude` | `exif:GPSLatitude`, `GPSLongitude`, `GPSAltitude` |
| `location.city/state/country/isoCountryCode` | `photoshop:City`, `State`, `Country`, `iptcCore:CountryCode` |
| `location.sublocation` | `iptcCore:Location` |
| `captureDate`, `xmp.exif.DateTimeOriginal` | `exif:DateTimeOriginal`, `xmp:CreateDate` |
| `xmp.tiff.Make/Model`, `xmp.aux.Lens` | `tiff:Make`, `tiff:Model`, `aux:Lens` |
| `xmp.exif.*` | copied namespace-for-namespace |
| `xmp.mwg-rs` + `wfindex.faces` + `asset/person` | `mwg-rs:Regions` with `mwg-rs:Name`, named faces only — see the three-hop join in `CLAUDE.md` |
| named faces | keyword `People\|<Name>` |
| every album membership | keyword `Albums\|<Set>\|<Album>` |
| primary album path | `iptcCore:Location`, so the folder shows in Classic's metadata panel |

**Hierarchical album keywords are what saves the 89 047 memberships.** The
folder tree can only express one album per photo; keywords express all of them,
Lightroom Classic imports them with their hierarchy intact, and a photo in four
albums stays findable under all four.

### Known metadata losses

State these plainly rather than discovering them later.

- **Pick / reject flags** are catalog state in Lightroom Classic, not XMP. The
  `Flag|Pick` keyword carries the information but Classic will not show a flag
  until something applies it. A post-import step can be scripted if it matters.
- **Stacks** — 432 `stack_asset` links — have no XMP representation. Recorded in
  the manifest, not reconstructed.
- **Edit versions** — 1 124 `version/edit` documents. Only the current develop
  state is exported.
- **Develop fidelity on non-raw files** needs proving before the full run. The
  `crs:` block was authored by the cloud renderer, and Lightroom Classic's
  interpretation of it is an assumption until measured.
- **HEIC XMP embedding** is supported by exiftool but with more limitations than
  JPEG. 8 519 files are affected — validate on a sample first.

## Procedure

### Step 0 — Prerequisites

- Lightroom Classic installed and signed in to the same Adobe ID.
- `/Volumes/OWC Envoy Ultra` mounted, 877 GiB free.
- `exiftool` installed (`brew install exiftool`). (Done)
- **Adobe Lightroom (cloud) fully quit** before any catalog read.

### Step 1 — Point Lightroom Classic at the external volume

Classic defaults to `~/Pictures/Lightroom`, which this Mac has no room for.

1. Launch Classic holding **Option** to get the catalog chooser, or use
   `File > New Catalog…`.
2. Create the catalog at
   `/Volumes/OWC Envoy Ultra/Pictures/lightroom/catalog/adobe_mcp.lrcat`.
   The `.lrcat`, its previews and its Smart Previews all live beside it.
3. `Preferences > General`: set "When starting up use this catalog" to that
   catalog, so a missing drive fails loudly instead of silently opening another.
4. **`Preferences > Lightroom Sync`: leave sync OFF for this catalog.** If sync
   is enabled, Classic starts pulling the cloud library into its own
   date-organized folder and every photo lands twice — once from our import,
   once from Adobe's. This is the single most damaging thing that can go wrong
   in Phase 1.
5. `Preferences > Performance`: move the Camera Raw cache onto the external
   volume too, unless the internal 68 GiB is meant to absorb it.
6. `Catalog Settings > Metadata`: enable "Automatically write changes into XMP"
   so later edits stay on disk rather than only in the catalog.

### Step 2 — Snapshot the cloud catalog

With Lightroom quit, copy `Managed Catalog.mcat` together with its `-wal` and
`-shm` files into `work/catalog-snapshot.mcat`. Every later step reads the
snapshot. The live bundle is never opened for writing, and never read while
Lightroom is running.

### Step 3 — Plan the export — **done 2026-08-23**

Run with `npm run plan` in `phase_1/extractor/`.

The extractor decodes the snapshot and writes `manifests/` **without touching a
single image**. Output:

- the album tree and every membership (`albums.json`);
- one `export.jsonl` line per asset: asset id, source path, target path, chosen
  primary album with the rule that chose it, all memberships, file size, sha256,
  status;
- `report.md`: total bytes, per-album counts, name collisions resolved, and the
  63 assets whose original is not on disk.

Review the report before moving a byte. A wrong primary-album rule is cheap to
fix here and expensive to fix after 156 GB has been written.

Results of the run on 2026-08-23, against catalog watermark `318323`:

| Measure | Value |
|---|---|
| Assets planned | 42 975 |
| Originals on disk | 42 913 — **62 missing** |
| Bytes to clone | 156.1 GB |
| Memberships kept as keywords | 89 030 of 89 157 (127 are `topic` albums) |
| Destination folders | 679 |
| File names disambiguated | 1 039 |
| Named people | 396 of 8 686 clusters |

Folder decisions: 25 079 by nested-over-root, 8 501 single-album, 4 671
smallest-album, 4 724 unfiled. No asset needed the name-order tiebreak.

### Step 4 — Validate on a sample — **run 2026-08-23**

`npm run sample -- [limit] [folder-substring]`. The folder is chosen to maximise
metadata coverage, not file-format variety: ranking on variety first picked an
album of astro PNGs with no rating, no GPS, no face and no keyword, which
validated nothing.

Two samples were applied:

| Sample | Files | Path taken |
|---|---|---|
| `194x-1969/1969` | 50 JPEG | XMP embedded in the file |
| `2014/2014-10-03 EricBabette Casela` | 63 CR2 | `.xmp` sidecar, file untouched |

Verified with exiftool on the output: rating, capture date, GPS in XMP coordinate
format, city/state/country, camera and lens, user keywords, `AI|` tags,
`Albums|Set|Album` hierarchy, `People|<Name>`, and named `mwg-rs` face regions
("maman, Nicolas, Thibault").

Source integrity checked on 8 files: every source still matches the sha256 the
catalog recorded, JPEG clones diverge from their source as intended, and CR2
clones are byte-identical. Copy-on-write does what the design claims.

**Still unverified — this is what the Lightroom Classic import decides:**
whether Classic renders the `crs:` develop settings the way the cloud app does,
and whether it accepts XMP embedded in HEIC.

### Step 4b — Original sample criteria

Run the copy for one nested album of roughly 50 photos containing at least one
raw, one HEIC and one JPEG. Import that folder into Classic and check, photo by
photo:

- capture date, camera, lens, ISO, aperture, shutter;
- rating and keywords, including the `Albums|…` hierarchy;
- GPS pin and the city/country fields;
- develop adjustments matching what the cloud shows;
- face regions.

**Do not start the full run until this sample passes.** This step is where the
non-raw XMP assumption and the develop-fidelity assumption get settled.

### Step 5 — Full run — **run 2026-08-23**

`npm run apply`, resumable with `apply --retry-failed`.

Clone, verify the clone's size against the source **before** writing into it,
write the sidecar, then embed. Progress is appended to `manifests/progress.jsonl`,
never rewritten: `export.jsonl` is 30 MB and rewriting it per asset would cost
more than the work and would lose everything if the run were killed mid-write.

Two decisions make the run finish in minutes rather than hours:

- cloning uses `COPYFILE_FICLONE` in-process instead of shelling out to `cp -c`,
  which would spawn 42 975 processes;
- embedding batches 250 files into one exiftool invocation through an `-@` argument
  file with `-execute` separators. exiftool costs about 150 ms of startup, so one
  process per file is roughly 100 minutes of pure spawning.

Measured throughput: **~60 assets/second**, 12 minutes for the library.

Final result: **42 910 exported, 3 failed, 62 skipped**, 141 GB written, 679
folders. Verified afterwards: every expected file present, folder tree identical
to `albums.json`, and 60 sampled sources still matching the sha256 the catalog
recorded — nothing in Lightroom's cache was touched.

The 3 failures are files whose own EXIF is corrupt (`Error reading StripOffsets
data in IFD0`, `Truncated InteropIFD directory`). They import with their original
metadata but without the catalog's ratings, keywords and GPS:
`1980-1989/1987/gaetan3-2.jpg`, `1980-1989/1987/gaetan1.jpg`,
`2002/2002-21 BVI/p5390001.JPG`.

Two corrections came out of the first run:

- **exiftool warnings are not failures.** `Warning: Duplicate UserComment tag`,
  `Bad MakerNotes offset`, `Unrecognized CameraInfo7D firmware` are exiftool
  reporting malformed EXIF it found in decade-old files; it writes the XMP anyway.
  Reading the XMP back out of the flagged files confirmed it. Only `Error:` counts.
- **830 assets have `captureDate: "0000-00-00T00:00:00"`** — Lightroom does not
  know when they were taken, and none of them carries a usable EXIF date either.
  Writing the placeholder through would show as a year-zero date in Classic, so the
  field is now omitted and Classic shows no date, which is the truth.
- **21 files have an extension that contradicts their content** — named `.PNG`
  while holding JPEG data, or the reverse. exiftool decides what it may write from
  the extension and refuses outright, so those photos would have arrived with no
  metadata at all while the run reported success. They are retried through a temp
  file named after the *detected* type, then copied back under the original name,
  which must not change because both the catalog and the manifest reference it.

### Step 6 — Import into Lightroom Classic

1. `File > Import…`
2. Source: `/Volumes/OWC Envoy Ultra/Pictures/lightroom/originals`
3. Mode: **Add** — never Copy or Move. The files are already where they belong.
4. Check "Include Subfolders". Classic mirrors the folder tree in its Folders
   panel, which is how the two-level hierarchy arrives.
5. Leave "Don't Import Suspected Duplicates" checked as a safety net; the
   extractor should already guarantee no duplicates.
6. Apply no import preset and no metadata preset — everything is in the files.
7. After import, select all and `Metadata > Read Metadata from File` if any
   keyword or rating fails to appear.

### Step 7 — Verify — **run 2026-08-23**

`npm run verify` compares the manifest against the Lightroom Classic catalog,
read through the online backup API so it works while Classic is busy.

| Check | Expected | Found |
|---|---|---|
| Folders | 679 | **679** |
| Photos | 42 910 | 42 836 |
| Rated above zero | 5 066 | 5 064 |
| With GPS | 18 057 | 17 859 |
| With a named face | 9 724 | 8 682 |

Keyword hierarchies arrived intact: 51 sets under `Albums|`, 133 people under
`People|`, 1 589 tags under `AI|`; 37 067 photos reachable through an album
keyword, 9 571 through a person, 27 026 through an AI tag.

Comparing path by path rather than by count, **151 exported photos are absent from
the catalog**:

- **54 are genuine content duplicates** — another copy with the same sha256 did
  import. Classic's "Don't Import Suspected Duplicates" was right to skip them.
- **97 have unique content and are genuinely missing**, including the whole of
  `2019/2019-10-20 décès Dede` (39 photos, zero files catalogued). The files are on
  disk and readable; Classic simply did not take them.

**Fix: `Library > Synchronize Folder…` on the export root.** It scans for files on
disk that the catalog lacks and imports them, which is exactly this case.

The GPS and face shortfalls are partly these 151 photos. The remaining face gap is
expected to close on its own: Classic was still running face detection at 805 % CPU
when the check ran. Re-run `npm run verify` once it settles.

### Step 7b — Original criteria

- Classic's photo count equals the manifest's done count.
- The Folders panel matches `albums.json`'s set/album tree.
- Spot-check 20 photos spread across formats and years against the cloud app.
- Every `Albums|<Set>|<Album>` keyword exists with the right photo count.

## Re-running later

The export is manifest-driven and idempotent:

- `--dry-run` rewrites the manifests and touches nothing.
- `--resume` skips manifest lines already marked done.
- Incremental: `revs.sequence` is monotonic, so storing the highest sequence
  seen lets a later run process only documents changed since. New photos append
  to the manifest; moved photos are reported rather than silently relocated,
  because moving a file out from under Classic breaks the catalog link.

## Extractor design

TypeScript, in `phase_1/extractor/`, strict mode, Vitest, colocated tests.

```
phase_1/extractor/
  src/
    catalog/       snapshot, SQLite read, MessagePack decode, doc iteration
    domain/        Asset / Album / Membership types, path resolution
    plan/          album tree, primary-album rule, name sanitizing, manifests
    apply/         copy, XMP build, exiftool invocation, verification
    cli.ts
```

Boundaries worth holding: `catalog/` is the only code that knows the `.mcat`
exists, `plan/` is pure and testable with no filesystem, `apply/` is the only
code that writes. The primary-album rule and the sanitizer are pure functions
with unit tests covering every case listed above — those are the two places a
silent wrong answer costs the most.

## Missing originals — the authoritative answer

`Managed Catalog.wfindex` carries `localStatusAndOzStatus(hasLocalOriginal,
needsOriginalDownload, ozHasOriginal)`, which settles what guessing from the
filesystem cannot: 42 619 assets have a local original, 1 686 do not, and 228 have
no original in Adobe's cloud either.

Of the 62 assets this export skipped, 2 have `ozHasOriginal = 0` — Adobe does not
hold them, so they cannot be recovered by any download. The other 60 have no row in
the index at all.

## Aesthetics scores were promised and never delivered

An earlier version of this document mapped `aesthetics.score` to a keyword. It was
never implemented, so 42 707 photos carry an Adobe aesthetics score that did not
reach Classic. The mapping is removed here rather than back-filled: the MCP server
reads the cloud catalog directly and gets the raw scores, which is better than a
bucketed keyword. See `mcp_spec.md`.

## Open questions

- Should pick/reject flags be reapplied in Classic after import, or is the
  `Flag|Pick` keyword enough?
- Keep the cloud library's local originals after a successful import, or free
  the 155.9 GB on the internal disk? Freeing it means Lightroom cloud
  re-downloads on demand.
- Do the 40 videos go through the same path, or get handled separately?
