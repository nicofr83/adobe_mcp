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
  dateSource     TEXT NOT NULL,   -- logbook-bracket | logbook-interpolated | manual
  latitude       REAL, longitude REAL,
  positionSource TEXT,
  evidence       TEXT NOT NULL,   -- JSON array of log_entry ids
  spanHours      REAL,
  confidence     TEXT NOT NULL,   -- proposed | manual
  createdAt      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS proposals_date ON proposals(date);
`;
