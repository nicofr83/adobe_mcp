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
const DM = /^\s*(\d{1,3})[.\s](\d{1,2})(?:\.(\d{1,2}))?\s*([NSEW])\s*$/iu;

/** A latitude cannot pass the pole, and a longitude cannot pass the antimeridian. */
const MAX_DEGREES = { lat: 90, lon: 180 } as const;

type Axis = 'lat' | 'lon';

/**
 * Degrees, minutes and an axis into a signed decimal degree.
 *
 * The axis is passed in rather than read off the letter, because the letter is
 * the one thing a cell most often omits — and when it is there it can be wrong.
 */
function toDecimal(
  degrees: number, minutes: number, axis: Axis, negative: boolean, raw: string,
): number {
  if (minutes >= 60) {
    throw new Error(
      `minutes >= 60 in ${JSON.stringify(raw)} — this is not degrees-and-minutes, ` +
        'so it was probably read as decimal degrees',
    );
  }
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
  return negative ? -value : value;
}

export function parseDegreesMinutes(raw: string): number {
  const m = DM.exec(raw);
  if (m === null) throw new Error(`unparseable position: ${JSON.stringify(raw)}`);
  const hemisphere = (m[4] ?? '').toUpperCase();
  return toDecimal(
    Number(m[1]),
    Number(m[2]) + (m[3] === undefined ? 0 : Number(`0.${m[3]}`)),
    hemisphere === 'N' || hemisphere === 'S' ? 'lat' : 'lon',
    hemisphere === 'S' || hemisphere === 'W',
    raw,
  );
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
 * One figure group: degrees, minutes, an optional fraction of a minute, and a
 * hemisphere letter that is very often not written at all.
 *
 * The separator between degrees and minutes is whatever the pen produced that
 * day — `38.41`, `38 41`, `38-41`, `33:03`. A leading minus is left outside the
 * group on purpose: in `-9.20.24W` it is a sign the letter already carries, not
 * a separator.
 *
 * The fraction of a minute is only ever written after a point, and letting it
 * take a space too made a token eat its neighbour: `18.25 164.36` came out as
 * 18 degrees 25.16 minutes and 4 degrees 36 minutes, having lifted the `16` off
 * the front of the longitude.
 */
const TOKEN = /(\d{1,3})[.\s,:-]\s*(\d{1,2})(?:\.(\d{1,2}))?\s*([NSEW])?/giu;

/**
 * Reads a whole Position cell, or returns null.
 *
 * Null is a normal answer, not an error: before the August 1999 departure the
 * column holds place names (`N Alcantara`, `Arrivée Cascais`) rather than
 * coordinates. Those belong in `placeName`, and the caller decides which.
 *
 * **Exactly two figure groups, or nothing.** `Sud 1.5m Sesimbra` is a depth and
 * a village; inventing a longitude for it would be worse than leaving the cell
 * as the place name it is. `9.15.8` on its own is half a fix and stays half.
 *
 * **A missing letter is read as north and west.** 201 cells were filed as place
 * names for want of a letter; read this way all 99 that yield two clean groups
 * fall inside 5-50 N and 85-0 W, not one outside. Of the positions that do
 * carry letters, none is south and none is east — the boat sailed Portugal to
 * the Caribbean and back, and never left the western Atlantic.
 */
export function parsePositionPair(raw: string): { lat: number; lon: number } | null {
  const tokens = [...raw.matchAll(TOKEN)];
  if (tokens.length !== 2) return null;

  const read = (m: RegExpMatchArray, fallback: Axis): { axis: Axis; negative: boolean } => {
    const letter = (m[4] ?? '').toUpperCase();
    if (letter === '') return { axis: fallback, negative: fallback === 'lon' };
    const axis: Axis = letter === 'N' || letter === 'S' ? 'lat' : 'lon';
    return { axis, negative: letter === 'S' || letter === 'W' };
  };

  const [first, second] = tokens as [RegExpMatchArray, RegExpMatchArray];
  const a = read(first, 'lat');
  let b = read(second, 'lon');
  // A pair is one latitude and one longitude. Four cells read `17.32N 62.23.9N`
  // or `18.16 N 63.39 N` — the W taken for an N — and believing the letter put
  // the boat in the Indian Ocean.
  if (a.axis === 'lat' && b.axis === 'lat') b = { axis: 'lon', negative: true };
  // Two longitudes and no latitude cannot be repaired by guessing which figure
  // was meant to be which. Left for a person, as the plausibility check is.
  if (a.axis === b.axis) return null;

  try {
    const value = (m: RegExpMatchArray, side: { axis: Axis; negative: boolean }): number =>
      toDecimal(
        Number(m[1]),
        Number(m[2]) + (m[3] === undefined ? 0 : Number(`0.${m[3]}`)),
        side.axis, side.negative, raw,
      );
    const one = value(first, a);
    const two = value(second, b);
    return a.axis === 'lat' ? { lat: one, lon: two } : { lat: two, lon: one };
  } catch {
    return null;
  }
}
