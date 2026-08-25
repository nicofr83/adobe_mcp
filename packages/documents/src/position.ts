/**
 * Positions in this logbook are DEGREES AND MINUTES, never decimal degrees.
 *
 * `14.43.9N` is 14°43.9′N. The proof is on page 24: the column runs `14.54N`
 * then `15.02N`, minutes rolling over from 54 to 02 as the degree increments.
 * Read as decimal that pair is 48 km wrong and looks entirely reasonable, which
 * is why this module rejects minutes ≥ 60 rather than trusting the caller.
 */
const DM = /^\s*(\d{1,3})[.\s](\d{1,2})(?:[.\s](\d))?\s*([NSEW])\s*$/iu;

export function parseDegreesMinutes(raw: string): number {
  const m = DM.exec(raw);
  if (m === null) throw new Error(`unparseable position: ${JSON.stringify(raw)}`);
  const degrees = Number(m[1]);
  const minutes = Number(m[2]) + (m[3] === undefined ? 0 : Number(m[3]) / 10);
  if (minutes >= 60) {
    throw new Error(
      `minutes >= 60 in ${JSON.stringify(raw)} — this is not degrees-and-minutes, ` +
        'so it was probably read as decimal degrees',
    );
  }
  const value = degrees + minutes / 60;
  const hemisphere = (m[4] ?? '').toUpperCase();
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
  const candidates = raw.trim().match(/\d{1,3}[.\s]\d{1,2}(?:[.\s]\d)?\s*[NSEW]/giu) ?? [];
  if (candidates.length !== 2) return null;
  try {
    const [first, second] = candidates.map((c) => parseDegreesMinutes(c)) as [number, number];
    // Latitude is written first here, but the hemisphere letter is what settles
    // it — a cell reading "45.35W 15.02N" must not be read upside down.
    const latFirst = /[NS]\s*$/iu.test(candidates[0] as string);
    return latFirst ? { lat: first, lon: second } : { lat: second, lon: first };
  } catch {
    return null;
  }
}
