/**
 * The derived index.
 *
 * Neither source can be queried directly: the cloud catalog needs 42 975 MessagePack
 * payloads decoded per request, and the Classic catalog is 514 MB. This schema is
 * flattened for the questions the tools actually ask, and rebuilt from scratch —
 * a full build takes under a minute, so incremental complexity buys nothing yet.
 */
export const SCHEMA = `
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS photos(
  id              INTEGER PRIMARY KEY,
  cloudAssetId    TEXT UNIQUE NOT NULL,
  path            TEXT UNIQUE NOT NULL,
  folder          TEXT NOT NULL,
  albumPath       TEXT,
  groupName       TEXT,
  year            INTEGER,
  month           INTEGER,
  day             INTEGER,
  sequence        INTEGER,
  dateSource      TEXT NOT NULL,
  captureDate     TEXT,
  rating          INTEGER,
  flag            TEXT,
  format          TEXT NOT NULL,
  fileSize        INTEGER,
  sha256          TEXT,
  width           INTEGER,
  height          INTEGER,
  aestheticsScore INTEGER,
  cameraMake      TEXT,
  cameraModel     TEXT,
  lens            TEXT,
  iso             INTEGER,
  aperture        REAL,
  shutter         TEXT,
  focalLength     REAL,
  latitude        REAL,
  longitude       REAL,
  altitude        REAL,
  city            TEXT,
  state           TEXT,
  country         TEXT,
  countryCode     TEXT,
  sublocation     TEXT,
  title           TEXT,
  description     TEXT,
  hasDevelop      INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS photos_year   ON photos(year, month);
CREATE INDEX IF NOT EXISTS photos_group  ON photos(groupName);
CREATE INDEX IF NOT EXISTS photos_place  ON photos(country, city);
CREATE INDEX IF NOT EXISTS photos_rating ON photos(rating);
CREATE INDEX IF NOT EXISTS photos_camera ON photos(cameraModel);
CREATE INDEX IF NOT EXISTS photos_sha    ON photos(sha256);
CREATE INDEX IF NOT EXISTS photos_capture ON photos(captureDate);

CREATE TABLE IF NOT EXISTS people(
  id    INTEGER PRIMARY KEY,
  name  TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS photo_people(
  photoId  INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  personId INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  x REAL, y REAL, w REAL, h REAL
);
CREATE INDEX IF NOT EXISTS photo_people_photo  ON photo_people(photoId);
CREATE INDEX IF NOT EXISTS photo_people_person ON photo_people(personId);

CREATE TABLE IF NOT EXISTS albums(
  id         INTEGER PRIMARY KEY,
  path       TEXT UNIQUE NOT NULL,
  setName    TEXT,
  albumName  TEXT NOT NULL,
  groupName  TEXT,
  year       INTEGER,
  month      INTEGER,
  dateSource TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS photo_albums(
  photoId INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  albumId INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS photo_albums_photo ON photo_albums(photoId);
CREATE INDEX IF NOT EXISTS photo_albums_album ON photo_albums(albumId);

-- kind: 'user' for keywords the person wrote, 'ai' for Adobe's auto-tags.
CREATE TABLE IF NOT EXISTS tags(
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  UNIQUE(name, kind)
);

-- confidence is null for user keywords and 48-98 for auto-tags. Classic threw the
-- confidence away; keeping it is what makes "my best beach photos" answerable.
CREATE TABLE IF NOT EXISTS photo_tags(
  photoId    INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  tagId      INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  confidence INTEGER
);
CREATE INDEX IF NOT EXISTS photo_tags_photo ON photo_tags(photoId);
CREATE INDEX IF NOT EXISTS photo_tags_tag   ON photo_tags(tagId, confidence);

-- A date and a position inferred from the ship's logbook for a photograph that
-- carries neither. Its OWN table, never columns on photos, and never folded into
-- captureDate: the moment a proposal is indistinguishable from an EXIF reading,
-- nobody can tell which of the two they are looking at, and the proposal wins by
-- looking the same. spanHours is the width of the bracket it was interpolated
-- inside — the error bound, stated rather than implied — and evidence names the
-- log entries it came from, so any proposal can be traced back to the page.
CREATE TABLE IF NOT EXISTS photo_proposals(
  photoId        INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
  date           TEXT NOT NULL,
  dateSource     TEXT NOT NULL,
  latitude       REAL, longitude REAL,
  positionSource TEXT,
  evidence       TEXT NOT NULL,
  spanHours      REAL,
  confidence     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS photo_proposals_date ON photo_proposals(date);

-- Why a photograph has no proposal. Its own table beside photo_proposals, and
-- for the same reason: an inference about a photograph never sits in the
-- photograph's own columns. A missing row in photo_proposals reads the same
-- whether the pass never reached the album or the logbook never named it, and
-- that difference is the whole point of keeping it.
CREATE TABLE IF NOT EXISTS photo_doubts(
  photoId   INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
  albumPath TEXT NOT NULL,
  reason    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS photo_doubts_reason ON photo_doubts(reason);

-- ocr is its own column, not part of caption, because they answer different
-- questions. caption describes a photo (title, description, dominant colour);
-- ocr is what is printed inside it. Folding them together made a search for
-- text in the image also match the colour word, so "grey" returned 24 056 photos
-- against a text-bearing corpus of 7 785.
CREATE VIRTUAL TABLE IF NOT EXISTS photos_fts USING fts5(
  path, groupName, albumPath, place, people, tags, caption, ocr,
  content='', tokenize='unicode61 remove_diacritics 2'
);
`;
