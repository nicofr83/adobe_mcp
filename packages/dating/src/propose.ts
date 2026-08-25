import type { Annotation } from './annotations.ts';
import { distributeAcross, interpolatePosition, type TimedFix } from './interpolate.ts';

export interface AlbumPhoto {
  readonly id: number;
  /** Position in the album's file order — the scan order, which for a roll of film is the shooting order. */
  readonly ordinal: number;
}

export interface IdentifiedFix extends TimedFix {
  readonly id: string;
}

export interface Window {
  readonly from: number;
  readonly to: number;
  readonly fixes: readonly IdentifiedFix[];
}

export interface Proposal {
  readonly photoId: number;
  readonly date: string;
  readonly dateSource: 'logbook-bracket' | 'manual';
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly positionSource: 'logbook-interpolated' | null;
  readonly evidence: readonly string[];
  readonly spanHours: number | null;
  readonly confidence: 'proposed' | 'manual';
}

/** Hand datings, keyed by photo id. They outrank every computed value. */
function handDatings(annotations: readonly Annotation[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const a of annotations) {
    if (a.kind !== 'dating' || a.target.type !== 'photo') continue;
    const value = a.value as { date?: unknown };
    if (typeof value.date === 'string') out.set(Number(a.target.id), value.date);
  }
  return out;
}

function surrounding(fixes: readonly IdentifiedFix[], at: number): [IdentifiedFix, IdentifiedFix] | null {
  for (let i = 1; i < fixes.length; i += 1) {
    const before = fixes[i - 1] as IdentifiedFix;
    const after = fixes[i] as IdentifiedFix;
    if (at >= before.at && at <= after.at) return [before, after];
  }
  return null;
}

/**
 * A date and a position for each photo, with the evidence that produced them.
 *
 * Nothing here is a fact. Every row says where it came from and how wide the
 * bracket was, so a reader can weigh it — and a hand dating replaces it outright
 * rather than being averaged with it.
 */
export function proposeForAlbum(
  photos: readonly AlbumPhoto[],
  window: Window | null,
  annotations: readonly Annotation[],
): Proposal[] {
  const byHand = handDatings(annotations);
  if (window === null) {
    return photos
      .filter((p) => byHand.has(p.id))
      .map((p) => ({
        photoId: p.id, date: byHand.get(p.id) as string, dateSource: 'manual' as const,
        latitude: null, longitude: null, positionSource: null,
        evidence: [], spanHours: null, confidence: 'manual' as const,
      }));
  }

  const ordered = [...photos].sort((a, b) => a.ordinal - b.ordinal);
  const spread = distributeAcross(ordered.length, window.from, window.to);
  const evidence = window.fixes.map((f) => f.id);
  const spanHours = (window.to - window.from) / 3.6e6;

  return ordered.map((photo, i) => {
    const hand = byHand.get(photo.id);
    const date = hand ?? (spread[i] as string);
    const at = Date.parse(`${date}T12:00:00Z`);
    const pair = surrounding(window.fixes, at);
    const position = pair === null ? null : interpolatePosition(pair[0], pair[1], at);
    return {
      photoId: photo.id,
      date,
      dateSource: hand === undefined ? ('logbook-bracket' as const) : ('manual' as const),
      latitude: position?.lat ?? null,
      longitude: position?.lon ?? null,
      positionSource: position === null ? null : ('logbook-interpolated' as const),
      evidence: pair === null ? evidence : [pair[0].id, pair[1].id],
      spanHours: position?.spanHours ?? spanHours,
      confidence: hand === undefined ? ('proposed' as const) : ('manual' as const),
    };
  });
}
