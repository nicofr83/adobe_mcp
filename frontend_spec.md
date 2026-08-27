# Frontend — specification

**Prototype built 2026-08-27**, in `packages/review`: a read-only HTTP server
over the three stores and one page of HTML. `npm run review` serves it on
127.0.0.1:4173. What follows is the specification; the prototype answers three
of its open questions and leaves the fourth open.

## Why it exists

The dating pass produces two kinds of row and neither can be finished by a
machine. **93 proposals** carry a date and often a position, each with the log
entries it was interpolated between and the width of the bracket. **920
photographs are in doubt**, each with a reason the pass gave for having nothing
to say. Both need a person to look at the photograph and decide.

Today that means SQL and `open` in Finder. The point of the frontend is to make
looking at them, and correcting them, quick.

## What it must do

1. **Show the photographs in doubt, grouped by album and reason.** The reasons
   are a closed set — `not-a-stay`, `album-not-in-logbook`, `no-place-in-name`,
   `out-of-logbook-period` — and they group naturally: a whole album is usually
   held up by one cause, and one decision often settles all of it.
2. **Show a proposal beside its evidence.** A date is worth nothing without the
   log entries it came from and the span it sits in. The reader has to be able
   to see the page and disagree.
3. **Take a correction, and a comment.** A date, a position, or a sentence
   saying why the pass was wrong. The comment matters as much as the date: it is
   what stops the same mistake being made again by the next pass.
4. **Mark a photograph, or a whole album, as needing eyes.** Year-level albums
   (`2000-2001/2000`, `2002/2002`) hold the photographs that were never filed
   into the right sub-album. They are not a dating problem, they are a sorting
   problem, and the frontend is where that gets sorted.

## Constraints the rest of the project imposes

**Nothing human is written to `dating.db` or `mcp-index.db`.** Both are derived
and rebuilt from scratch by their passes; a comment written there is gone at the
next build. Corrections and comments go to `data/annotations/*.jsonl` — tracked
in git, the one irreplaceable directory in the repository, and already the input
the dating pass reads.

**Re-processing is not a feature to build.** `npm run propose-dates` rebuilds
every proposal from `documents.db`, the index and the annotations, with no API
cost. The frontend writes an annotation and re-runs the pass; there is no queue
and no job state to model.

**An inference must never look like a reading.** The rule holds all the way from
`proposals` through `photo_proposals` to `get_photo`'s separate `proposal` field,
and the interface is the last place it could be broken. A proposed date and an
EXIF date must not be shown the same way.

## Open questions

- Where it runs. The MCP server already answers `search_photos`, `get_photo` and
  `get_image` over stdio; a local web app over an HTTP wrapper is the obvious
  shape, but nothing has been decided.
- Whether an annotation is written by the frontend directly or handed to a small
  writer that validates it first. `readAnnotations` throws on a malformed line,
  by design, and a frontend that can write an unreadable one would be a bad
  trade.
- Whether the album, rather than the photograph, is the unit of correction. Most
  reasons are album-wide, and 920 photographs across 39 albums is a very
  different amount of clicking depending on the answer.

## What the prototype settled

**Where it runs** — a `node:http` server on the loopback interface, no framework
and no dependency beyond `better-sqlite3`. It reads `dating.db`, `mcp-index.db`
and `documents.db` with `readonly: true` and writes to neither.

**Who writes the annotation** — `appendAnnotation`, the validating writer that
already refuses a reused id. The frontend never formats a JSONL line itself. An
annotation carrying neither a value nor a note is refused before it reaches the
file: it would say nothing and could never be acted on.

**Album or photograph** — both, and the distinction turned out to be between the
gesture and the record. The interface picks a whole album in one click, and
writes **one annotation per photograph**. The album is right for the hand; the
photograph is what the dating pass consumes, and a record naming the thing it
decided about still means something after the album's membership has changed.

**The loop is closed and was run end to end**: an annotation written from the
page, `propose-dates` re-run from the same page, and the photograph comes back
`('1999-09-28', 'manual', 'manual')` — the hand outranking the bracket.

Still open: **thumbnails are made with `sips` into the system temp directory** on
first view, which makes the first scroll through a large album slow. Whether to
pre-build them, and where they should live, is not decided.

## How an inference is kept from looking like a reading

The rule holds all the way to the pixel. Three colours, three prefixes, never
merged into one date field:

| | shown as |
|---|---|
| read from the file | green, plain — `1999-09-30 (exif)` |
| proposed by the pass | amber, italic, `≈` — `≈ 1999-09-30 (± 96 h · 32.98, -16.39)` |
| decided by hand | violet, bold, `✓` — `✓ 1999-09-28 — by hand` |

The bracket width travels with the proposal, because a date without the span it
sits in is worth nothing. A proposal that lost its evidence shows `no bracket`
rather than a number it cannot support.
