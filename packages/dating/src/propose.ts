import type { Annotation } from './annotations.ts';
import { distributeTimestamps, interpolatePosition, type TimedFix } from './interpolate.ts';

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
  /**
   * Describes `date` only. A hand dating (`'manual'`) says nothing about the
   * position: it can be `'manual'` while `latitude`/`longitude` are still
   * machine-interpolated — check `positionSource` for that half of the row.
   */
  readonly confidence: 'proposed' | 'manual';
}

/**
 * A `dating` annotation's `target.id` for a photo must resolve to that photo's
 * numeric id. `target.id` is `string | number` by contract (see
 * `annotations.ts`), so a typo like `'photo-two'` would otherwise become `NaN`
 * — matching no photo, indistinguishable from an annotation that was never
 * read. Throws instead, naming both ids, the same way a malformed line in the
 * source file throws rather than vanishing silently.
 */
function toPhotoId(annotation: Annotation): number {
  const raw = annotation.target.id;
  const id = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(id)) {
    throw new Error(
      `annotation ${annotation.id} has a malformed photo target id: ${JSON.stringify(raw)}`,
    );
  }
  return id;
}

/** Hand datings, keyed by photo id. They outrank every computed value. */
function handDatings(annotations: readonly Annotation[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const a of annotations) {
    if (a.kind !== 'dating' || a.target.type !== 'photo') continue;
    const value = a.value as { date?: unknown };
    if (typeof value.date === 'string') out.set(toPhotoId(a), value.date);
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
  const spread = distributeTimestamps(ordered.length, window.from, window.to);

  return ordered.map((photo, i) => {
    const hand = byHand.get(photo.id);
    // The timestamp that places the photo must be the same one that looks up
    // its bracket, or the two can drift (item 3: a re-parsed date can land a
    // few hours past the fix it was computed from). A hand dating has no
    // such timestamp; noon UTC of the stated day is the honest reading for it.
    const at = hand !== undefined ? Date.parse(`${hand}T12:00:00Z`) : (spread[i] as number);
    const date = hand ?? new Date(at).toISOString().slice(0, 10);
    const pair = surrounding(window.fixes, at);
    const position = pair === null ? null : interpolatePosition(pair[0], pair[1], at);
    return {
      photoId: photo.id,
      date,
      dateSource: hand === undefined ? ('logbook-bracket' as const) : ('manual' as const),
      latitude: position?.lat ?? null,
      longitude: position?.lon ?? null,
      positionSource: position === null ? null : ('logbook-interpolated' as const),
      // No pair, no claim: citing fixes or a span that did not bracket this
      // date would assert evidence the data does not support (item 1).
      evidence: pair === null ? [] : [pair[0].id, pair[1].id],
      spanHours: position?.spanHours ?? null,
      confidence: hand === undefined ? ('proposed' as const) : ('manual' as const),
    };
  });
}
