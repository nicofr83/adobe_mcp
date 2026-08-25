/**
 * The content store is keyed by `sha256`, never by path.
 *
 * The corpus is immutable — exported photos are never edited, only new ones
 * appear under `originals/_root/`. So every row here is a permanent fact about a
 * byte sequence: a re-export, a rename or a folder move costs nothing, and a
 * duplicated file is computed once and serves both rows.
 *
 * One exception, for raw only. `decodeSource` reads the pre-decoded 16-bit PNG
 * when it exists and the original raw otherwise, and the two demosaics disagree
 * slightly: measured on one CR2, the dHash differs by 7 bits and the mean colour
 * by one unit per channel. So a raw's row is a fact about its bytes AND about
 * which decode produced it. It matters only across time — a raw computed by
 * fallback keeps that hash after someone later pre-decodes it — since two copies
 * of one file share a sha256 and are computed once. All 766 raws in this library
 * have their PNG, so no row here was produced by the fallback path.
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
