/**
 * Positions in this logbook are DEGREES AND MINUTES, never decimal degrees.
 *
 * `14.43.9N` is 14°43.9′N. The proof is on page 24: the column runs `14.54N`
 * then `15.02N`, minutes rolling over from 54 to 02 as the degree increments.
 * Read as decimal that pair is 48 km wrong and looks entirely reasonable, which
 * is why this module rejects minutes ≥ 60 rather than trusting the caller.
 */
/**
 * The fraction of a minute takes one digit or two. `38.50.46N` is 38 degrees
 * 50.46 minutes; allowing only one made the pattern slide right and match
 * `50.46N` — 50 degrees 46 minutes, 1 300 km north, and nothing downstream
 * could tell. Six cells in the book are written that way.
 */
const DM = /^\s*(\d{1,3})[.\s](\d{1,2})(?:[.\s](\d{1,2}))?\s*([NSEW])\s*$/iu;

/** A latitude cannot pass the pole, and a longitude cannot pass the antimeridian. */
const MAX_DEGREES = { lat: 90, lon: 180 } as const;

export function parseDegreesMinutes(raw: string): number {
  const m = DM.exec(raw);
  if (m === null) throw new Error(`unparseable position: ${JSON.stringify(raw)}`);
  const degrees = Number(m[1]);
  const minutes = Number(m[2]) + (m[3] === undefined ? 0 : Number(`0.${m[3]}`));
  if (minutes >= 60) {
    throw new Error(
      `minutes >= 60 in ${JSON.stringify(raw)} — this is not degrees-and-minutes, ` +
        'so it was probably read as decimal degrees',
    );
  }
  const hemisphere = (m[4] ?? '').toUpperCase();
  const axis = hemisphere === 'N' || hemisphere === 'S' ? 'lat' : 'lon';
  // `1556.5N` is 15 degrees 56.5 minutes with the space lost, and `6451.5 W` is
  // 64 degrees 51.5 minutes. Read as 556 and 451 degrees they passed every test
  // there was, because degrees were never bounded at all.
  if (degrees > MAX_DEGREES[axis]) {
    throw new Error(
      `${degrees} degrees in ${JSON.stringify(raw)} — past the ` +
        `${axis === 'lat' ? 'pole' : 'antimeridian'}, so a separator was lost`,
    );
  }
  const value = degrees + minutes / 60;
  return hemisphere === 'S' || hemisphere === 'W' ? -value : value;
}

export function formatDegreesMinutes(value: number, axis: 'lat' | 'lon'): string {
  const negative = value < 0;
  const abs = Math.abs(value);
  let degrees = Math.floor(abs);
  // Round to whole tenths-of-a-minute in one step rather than flooring the raw
  // minutes and rounding the remainder separately: that two-stage approach lets
  // float noise (e.g. a minutes value of 54.99999999999986 instead of 55) floor
  // to the wrong whole minute before the rounding ever sees it.
  const minutesTenths = Math.round((abs - degrees) * 600);
  let whole = Math.floor(minutesTenths / 10);
  const tenths = minutesTenths % 10;
  if (whole >= 60) {
    degrees += 1;
    whole -= 60;
  }
  const hemisphere = axis === 'lat' ? (negative ? 'S' : 'N') : (negative ? 'W' : 'E');
  return `${degrees}.${String(whole).padStart(2, '0')}.${tenths}${hemisphere}`;
}

/**
 * Reads a whole Position cell, or returns null.
 *
 * Null is a normal answer, not an error: before the August 1999 departure the
 * column holds place names (`N Alcantara`, `Arrivée Cascais`) rather than
 * coordinates. Those belong in `placeName`, and the caller decides which.
 */
export function parsePositionPair(raw: string): { lat: number; lon: number } | null {
  // Same shape as DM, and it has to stay that way. Fixing the fraction of a
  // minute in DM alone changed nothing: this scanner still cut `50.46N` out of
  // `38.50.46N` and handed a well-formed, wrong candidate to a parser with no
  // way to know what had been left on the floor.
  const candidates = raw.trim().match(/\d{1,3}[.\s]\d{1,2}(?:[.\s]\d{1,2})?\s*[NSEW]/giu) ?? [];
  if (candidates.length !== 2) return null;
  const isLatitude = (c: string): boolean => /[NS]\s*$/iu.test(c);
  const [a, b] = candidates as [string, string];
  try {
    // A pair is one latitude and one longitude. Four cells read `17.32N
    // 62.23.9N` or `18.16 N 63.39 N` — the W taken for an N — and believing the
    // letter put the boat in the Indian Ocean. The second half of a pair is the
    // longitude, and this book never leaves the western Atlantic: of 543
    // positions read before this, none is south and none is east.
    if (isLatitude(a) && isLatitude(b)) {
      return {
        lat: parseDegreesMinutes(a),
        lon: -Math.abs(parseDegreesMinutes(b.replace(/[NS](\s*)$/iu, 'W$1'))),
      };
    }
    const [first, second] = [a, b].map((c) => parseDegreesMinutes(c)) as [number, number];
    // Latitude is written first here, but the hemisphere letter is what settles
    // it — a cell reading "45.35W 15.02N" must not be read upside down.
    return isLatitude(a) ? { lat: first, lon: second } : { lat: second, lon: first };
  } catch {
    return null;
  }
}
