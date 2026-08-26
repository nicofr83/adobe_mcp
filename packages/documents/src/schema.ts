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
  endLat     REAL, endLon   REAL,
  -- Where the span came from: 'passages' when the page names its own day,
  -- 'carried' when it names none and continues the page before it. A carried
  -- day is an inference, and a reader has to be able to tell.
  spanSource TEXT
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

-- What the model actually said, verbatim, before anything parsed it.
--
-- The parser is wrong more often than the model is: the merged "Date Heure"
-- heading, the year written only on a pasted sticker, the 18th month. Each of
-- those was found after the page had been read and paid for, and without the
-- reply on disk every fix means buying all 155 pages again. Kept even when the
-- parse fails — that is the case worth keeping.
CREATE TABLE IF NOT EXISTS page_replies(
  pageId TEXT NOT NULL REFERENCES pages(id),
  mode   TEXT NOT NULL,
  reply  TEXT NOT NULL,
  at     TEXT NOT NULL,
  PRIMARY KEY (pageId, mode)
);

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
`;
