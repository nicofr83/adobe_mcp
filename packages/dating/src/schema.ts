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

-- Why a photograph has none of the above.
--
-- An absent proposal reads the same whether the pass never reached the album,
-- the logbook never named it, or the mentions were too thin to call a stay.
-- The reason exists only while the decision is being taken, so it is written
-- here at that moment. Nothing human belongs in this table: it is derived and
-- rebuilt like the rest of this database, and a comment written on a doubt
-- would not survive the next pass. Those go to data/annotations/.
CREATE TABLE IF NOT EXISTS unresolved(
  -- Same key as proposals, and for the same reason: the cloud catalog's asset id.
  photoId   TEXT PRIMARY KEY,
  albumPath TEXT NOT NULL,
  -- One of the values of UnresolvedReason in unresolved.ts.
  reason    TEXT NOT NULL,
  -- JSON array of the stays the album could be, when reason is 'several-visits';
  -- NULL for every other reason. A doubt that arrives without its options makes
  -- the reader do the work the pass was meant to have done.
  candidates TEXT,
  createdAt TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS unresolved_reason ON unresolved(reason);
`;
