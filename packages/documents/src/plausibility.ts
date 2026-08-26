export interface Fix {
  readonly id: string;
  readonly at: string;
  readonly lat: number | null;
  readonly lon: number | null;
}

export interface Flag {
  readonly fromId: string;
  readonly toId: string;
  readonly km: number;
  readonly hours: number;
  readonly knots: number;
}

const EARTH_KM = 6371;
const KM_PER_NM = 1.852;

/**
 * A boat under sail averages 5-8 knots and this one logged a 10-knot peak
 * (`Pointe à 10 noeuds au GPS`, page 24). 15 leaves headroom for a fast run
 * while still catching a misread degree of longitude, which is 107 km at this
 * latitude. A misread of ten minutes, 18 km, passes unnoticed — this is a guard
 * against gross error, not a proof of correctness.
 */
export const DEFAULT_MAX_KNOTS = 15;

export function haversineKm(a: Fix, b: Fix): number {
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const [aLat, aLon, bLat, bLon] = [a.lat ?? 0, a.lon ?? 0, b.lat ?? 0, b.lon ?? 0];
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Flags consecutive fixes that no boat could have sailed between.
 *
 * It does NOT say which of the two is wrong, and must not try: the same signal
 * comes from a misread digit, a row the transcription skipped, and a misread
 * time. It reports the pair and the arithmetic, and a person resolves it.
 */
export function checkRun(
  fixes: readonly Fix[],
  maxKnots: number = DEFAULT_MAX_KNOTS,
): Flag[] {
  const located = fixes.filter((f): f is Fix & { lat: number; lon: number } =>
    f.lat !== null && f.lon !== null);
  const flags: Flag[] = [];
  for (let i = 1; i < located.length; i += 1) {
    const from = located[i - 1] as Fix;
    const to = located[i] as Fix;
    const km = haversineKm(from, to);
    const hours = (Date.parse(to.at) - Date.parse(from.at)) / 3.6e6;
    // Zero or negative elapsed time is itself a fault — a duplicated or
    // out-of-order timestamp — so surface it rather than dividing by it.
    const knots = hours > 0 ? km / hours / KM_PER_NM : Number.POSITIVE_INFINITY;
    if (knots > maxKnots) flags.push({ fromId: from.id, toId: to.id, km, hours, knots });
  }
  return flags;
}

/**
 * The fixes that are wrong, as opposed to the legs that are impossible.
 *
 * `checkRun` reports a pair and refuses to say which end is at fault, and that
 * is right: one impossible leg has two possible authors and the arithmetic
 * cannot choose. But a fix that cannot be reached from the one before it AND
 * cannot reach the one after it is the only term the two legs have in common.
 * `18.25 164.36` was read as 18°25′N 164°36′W — the Pacific, an hour after and
 * an hour before two Caribbean anchorages — and nothing but its own two legs
 * was needed to convict it.
 *
 * Endpoints are never named: they have one leg, and one leg is a pair.
 */
export function findOutliers(
  fixes: readonly Fix[],
  maxKnots: number = DEFAULT_MAX_KNOTS,
): string[] {
  const located = fixes.filter((f): f is Fix & { lat: number; lon: number } =>
    f.lat !== null && f.lon !== null && Number.isFinite(Date.parse(f.at)));
  const impossible = (from: Fix, to: Fix): boolean => {
    const hours = (Date.parse(to.at) - Date.parse(from.at)) / 3.6e6;
    if (hours <= 0) return false;
    return haversineKm(from, to) / hours / KM_PER_NM > maxKnots;
  };
  const out: string[] = [];
  for (let i = 1; i < located.length - 1; i += 1) {
    const before = located[i - 1] as Fix;
    const here = located[i] as Fix;
    const after = located[i + 1] as Fix;
    if (impossible(before, here) && impossible(here, after)) out.push(here.id);
  }
  return out;
}
