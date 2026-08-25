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
 * Spreads `count` photos evenly inside a window, as timestamps.
 *
 * Evenly, not at the edges: an album's photos were taken during a leg, not at
 * the instant it started and the instant it ended.
 *
 * Kept distinct from `distributeAcross` so a caller that needs to bracket a
 * photo against `TimedFix`es (as `propose.ts` does) can use the same instant
 * it derives the date string from — the two must never be computed
 * separately, or a photo's date and its bracket can silently disagree.
 */
export function distributeTimestamps(count: number, from: number, to: number): number[] {
  if (count <= 0) return [];
  const step = (to - from) / (count + 1);
  return Array.from({ length: count }, (_, i) => from + step * (i + 1));
}

/** Same spread, rendered as ISO dates. See `distributeTimestamps` for why the two are split. */
export function distributeAcross(count: number, from: number, to: number): string[] {
  return distributeTimestamps(count, from, to).map((t) => new Date(t).toISOString().slice(0, 10));
}
