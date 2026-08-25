export interface TimedFix {
  readonly at: number;
  readonly lat: number;
  readonly lon: number;
}

export interface Position {
  readonly lat: number;
  readonly lon: number;
  /** Hours between the two fixes. The error is bounded by how far apart they were. */
  readonly spanHours: number;
}

/**
 * Linear interpolation between two fixes.
 *
 * A boat under sail moves slowly and predictably enough for this to be worth
 * more than nothing, and the error is bounded by the gap between the fixes,
 * which is why `spanHours` travels with the answer.
 *
 * Outside the pair it returns null rather than extrapolating: beyond the last
 * fix the boat could be anywhere, and a linear guess would look like data.
 */
export function interpolatePosition(
  before: TimedFix,
  after: TimedFix,
  at: number,
): Position | null {
  const span = after.at - before.at;
  if (span <= 0) return null;
  if (at < before.at || at > after.at) return null;
  const t = (at - before.at) / span;
  return {
    lat: before.lat + (after.lat - before.lat) * t,
    lon: before.lon + (after.lon - before.lon) * t,
    spanHours: span / 3.6e6,
  };
}

/**
 * Spreads `count` photos evenly inside a window, as ISO dates.
 *
 * Evenly, not at the edges: an album's photos were taken during a leg, not at
 * the instant it started and the instant it ended.
 */
export function distributeAcross(count: number, from: number, to: number): string[] {
  if (count <= 0) return [];
  const step = (to - from) / (count + 1);
  return Array.from({ length: count }, (_, i) =>
    new Date(from + step * (i + 1)).toISOString().slice(0, 10));
}
