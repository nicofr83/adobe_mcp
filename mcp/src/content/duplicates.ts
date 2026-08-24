import fs from 'node:fs';
import Database from 'better-sqlite3';

const MASK = 0xffffffffffffffffn;

/**
 * Hamming distance between two 64-bit perceptual hashes.
 *
 * Readable reference implementation, not the hot path — `findDuplicates` below
 * does the pairwise scan on plain 32-bit numbers instead, because this one is too
 * slow to run 880 million times. The two are pinned to agree by the fastPopcount
 * test in duplicates.test.ts; if this changes, that test will catch drift.
 */
export function hamming(a: bigint, b: bigint): number {
  let diff = (a ^ b) & MASK;
  let count = 0;
  while (diff !== 0n) {
    diff &= diff - 1n;
    count += 1;
  }
  return count;
}

/** SWAR popcount over a 32-bit unsigned value — the `>>>` keeps every shift unsigned. */
function popcount32(v: number): number {
  let x = v - ((v >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return (x * 0x01010101) >>> 24;
}

export interface DuplicateGroup {
  readonly distance: number;
  readonly photos: { readonly id: number; readonly path: string }[];
}

/**
 * Pairs of photos whose framing matches, nearest first.
 *
 * The content store (`dhash` per sha256) is optional and lives outside the index —
 * see `index/content.ts` for why it gets its own read-only connection rather than an
 * `ATTACH`. A missing or empty store yields no duplicates rather than throwing: a
 * fresh clone has no content pass run yet.
 *
 * The brief this was built from estimated 43k hashes as "920 million comparisons —
 * about a second", reasoning from machine integers. `dhash` comes back from SQLite
 * as a BigInt, and BigInt xor/subtract allocate on every call; measured over the
 * 6 272 hashes actually on disk, the brief's straight port of `hamming` above ran
 * the full pairwise scan in 6.6s — extrapolating to ~295s at 42k rows, not ~1s.
 * Splitting each hash into two 32-bit halves once up front and comparing those with
 * plain-number XOR + SWAR popcount reran the same scan in 30ms (~1.3s extrapolated),
 * a ~220x speedup for one pass over the input instead of one BigInt op per pair.
 */
export function findDuplicates(
  db: Database.Database,
  contentPath: string,
  maxDistance: number,
  limit: number,
): DuplicateGroup[] {
  if (!fs.existsSync(contentPath)) return [];

  const content = new Database(contentPath, { readonly: true, fileMustExist: true });
  let hashBySha: Map<string, bigint>;
  try {
    const rows = content
      .prepare('SELECT sha256 AS sha256, dhash AS dhash FROM visual')
      .safeIntegers()
      .all() as { sha256: string; dhash: bigint }[];
    hashBySha = new Map(rows.map((r) => [r.sha256, r.dhash & MASK]));
  } finally {
    content.close();
  }
  if (hashBySha.size === 0) return [];

  const photos = db
    .prepare('SELECT id AS id, path AS path, sha256 AS sha256 FROM photos WHERE sha256 IS NOT NULL')
    .all() as { id: number; path: string; sha256: string }[];

  const ids: number[] = [];
  const paths: string[] = [];
  const matched: { id: number; path: string; hash: bigint }[] = [];
  for (const photo of photos) {
    const hash = hashBySha.get(photo.sha256);
    if (hash !== undefined) matched.push({ id: photo.id, path: photo.path, hash });
  }

  const count = matched.length;
  const los = new Int32Array(count);
  const his = new Int32Array(count);
  for (let i = 0; i < count; i += 1) {
    ids.push(matched[i]!.id);
    paths.push(matched[i]!.path);
    los[i] = Number(matched[i]!.hash & 0xffffffffn);
    his[i] = Number((matched[i]!.hash >> 32n) & 0xffffffffn);
  }

  const groups: DuplicateGroup[] = [];
  for (let i = 0; i < count && groups.length < limit; i += 1) {
    const loA = los[i]!;
    const hiA = his[i]!;
    for (let j = i + 1; j < count; j += 1) {
      const distance = popcount32(loA ^ los[j]!) + popcount32(hiA ^ his[j]!);
      if (distance > maxDistance) continue;
      groups.push({
        distance,
        photos: [
          { id: ids[i]!, path: paths[i]! },
          { id: ids[j]!, path: paths[j]! },
        ],
      });
      if (groups.length >= limit) break;
    }
  }
  return groups.sort((a, b) => a.distance - b.distance);
}
