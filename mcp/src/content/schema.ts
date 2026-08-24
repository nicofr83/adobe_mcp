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
