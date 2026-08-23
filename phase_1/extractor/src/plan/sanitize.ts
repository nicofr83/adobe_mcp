/**
 * Album and file names come from a cloud service that allows characters a macOS
 * folder cannot carry. `:` is the sharp edge: POSIX accepts it, but Finder renders
 * it as `/`, so a folder named "2 August 2022 21:25" appears as two folders.
 * Spaces are legal and are deliberately kept — album names read better with them.
 */
const ILLEGAL = /[/:\p{Cc}]/gu;

export function sanitizeName(name: string, fallback: string): string {
  const cleaned = name.replace(ILLEGAL, '-').replace(/[.\s]+$/u, '').trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Resolves name clashes inside one parent directory by appending ` (2)`, ` (3)`…
 * Callers must feed entries in a stable order, otherwise the same catalog would
 * produce a different tree on every run.
 */
export function makeUniqueName(taken: Set<string>, name: string): string {
  if (!taken.has(name)) {
    taken.add(name);
    return name;
  }
  for (let n = 2; ; n += 1) {
    const candidate = `${name} (${n})`;
    if (!taken.has(candidate)) {
      taken.add(candidate);
      return candidate;
    }
  }
}

/** Same idea for files, but the suffix goes before the extension. */
export function makeUniqueFileName(taken: Set<string>, fileName: string): string {
  const key = fileName.toLowerCase();
  if (!taken.has(key)) {
    taken.add(key);
    return fileName;
  }
  const dot = fileName.lastIndexOf('.');
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : '';
  for (let n = 2; ; n += 1) {
    const candidate = `${stem}_${n}${ext}`;
    if (!taken.has(candidate.toLowerCase())) {
      taken.add(candidate.toLowerCase());
      return candidate;
    }
  }
}
