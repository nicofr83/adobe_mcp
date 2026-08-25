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
