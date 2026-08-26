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
  -- The cloud catalog's asset id. NOT mcp-index's photos.id: build-index deletes
  -- that database and rebuilds it, reassigning every row id, so a proposal keyed
  -- by it would reattach itself to a different photograph on the next build.
  photoId        TEXT PRIMARY KEY,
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
