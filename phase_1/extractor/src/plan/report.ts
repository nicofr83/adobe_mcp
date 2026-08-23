import type { PersonDoc, PlannedAsset, PrimaryRule } from '../domain/types.ts';
import type { AlbumNode } from './albumTree.ts';

const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;

const count = <T>(items: readonly T[], key: (item: T) => string): Map<string, number> => {
  const out = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
};

const RULE_LABEL: Record<PrimaryRule, string> = {
  'only-album': 'belonged to exactly one album',
  'nested-over-root': 'nested album preferred over a root catch-all',
  'smallest-album': 'smallest album preferred',
  'name-order': 'tie broken by name, then id',
  unfiled: 'no user album — filed under _unfiled',
};

export interface ReportInput {
  readonly planned: readonly PlannedAsset[];
  readonly tree: ReadonlyMap<string, AlbumNode>;
  readonly people: readonly PersonDoc[];
  readonly watermark: number;
  readonly originalsRoot: string;
  readonly exportRoot: string;
  readonly generatedAt: string;
  /** Total album_asset links in the catalog, including Lightroom-generated albums. */
  readonly rawMemberships: number;
}

export function renderReport(input: ReportInput): string {
  const { planned, tree, people, watermark } = input;
  const missing = planned.filter((p) => p.missingSource);
  const present = planned.filter((p) => !p.missingSource);
  const totalBytes = present.reduce((sum, p) => sum + (p.fileSize ?? 0), 0);
  const byRule = count(planned, (p) => p.rule);
  const memberships = planned.reduce((sum, p) => sum + p.albumIds.length, 0);
  const renamed = planned.filter((p) => p.renamed);
  const namedPeople = people.filter((p) => p.name !== null);

  const folders = count(planned, (p) => p.targetPath.slice(0, p.targetPath.lastIndexOf('/')));
  const biggest = [...folders.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const lines: string[] = [
    '# Phase 1 export plan',
    '',
    `Generated ${input.generatedAt}. No image was read or written to produce this.`,
    '',
    '## Source',
    '',
    `- originals: \`${input.originalsRoot}\``,
    `- export root: \`${input.exportRoot}\``,
    `- catalog watermark (max \`revs.sequence\`): \`${watermark}\` — an incremental re-run resumes here`,
    '',
    '## Totals',
    '',
    '| Measure | Value |',
    '|---|---|',
    `| Assets planned | ${planned.length} |`,
    `| Originals found on disk | ${present.length} |`,
    `| **Originals missing** | **${missing.length}** |`,
    `| Bytes to clone | ${gb(totalBytes)} |`,
    `| Album memberships preserved as keywords | ${memberships} |`,
    `| Memberships in generated albums, dropped | ${input.rawMemberships - memberships} |`,
    `| Destination folders | ${folders.size} |`,
    `| File names disambiguated | ${renamed.length} |`,
    `| Face clusters | ${people.length}, of which named: ${namedPeople.length} |`,
    '',
    '## What the photos actually carry',
    '',
    'Measured across every planned asset. This is what the export has to preserve,',
    'and what the validation sample must exercise.',
    '',
    '| Metadata | Photos | Share |',
    '|---|---|---|',
    ...(
      [
        ['Develop settings', (p: PlannedAsset) => p.hasDevelop],
        ['Adobe auto-tags', (p: PlannedAsset) => p.hasAutoTags],
        ['GPS coordinates', (p: PlannedAsset) => p.hasGps],
        ['Place names', (p: PlannedAsset) => p.hasPlaceNames],
        ['Face regions', (p: PlannedAsset) => p.hasFaces],
        ['Face regions with a name', (p: PlannedAsset) => p.hasNamedFaces],
        ['Keywords', (p: PlannedAsset) => p.hasKeywords],
        ['Rating above zero', (p: PlannedAsset) => p.hasRating],
        ['Pick or reject flag', (p: PlannedAsset) => p.hasFlag],
      ] as const
    ).map(([label, has]) => {
      const n = planned.filter(has).length;
      return `| ${label} | ${n} | ${((n / planned.length) * 100).toFixed(1)} % |`;
    }),
    '',
    '## How each photo got its folder',
    '',
    '| Rule | Assets | Meaning |',
    '|---|---|---|',
  ];

  for (const rule of Object.keys(RULE_LABEL) as PrimaryRule[]) {
    lines.push(`| \`${rule}\` | ${byRule.get(rule) ?? 0} | ${RULE_LABEL[rule]} |`);
  }

  lines.push(
    '',
    `## Every destination folder (${biggest.length})`,
    '',
    'Ordered by photo count, then by path.',
    '',
    '| Folder | Photos |',
    '|---|---|',
    ...biggest.map(([folder, n]) => `| \`${folder.replace(input.exportRoot, '')}\` | ${n} |`),
    '',
    '## Albums that will receive no folder',
    '',
    'Every membership still becomes a keyword, so nothing is lost — these albums',
    'simply never won the primary-album rule for any of their photos.',
    '',
  );

  const used = new Set(planned.map((p) => p.primaryAlbumId).filter((id): id is string => id !== null));
  const unused = [...tree.values()]
    .filter((n) => n.album.subtype === 'collection' && !used.has(n.album.id))
    .sort((a, b) => a.cloudPath.localeCompare(b.cloudPath));
  lines.push(
    unused.length === 0
      ? '_None._'
      : unused.map((n) => `- \`${n.cloudPath}\``).join('\n'),
    '',
    '## Missing originals',
    '',
  );

  if (missing.length === 0) {
    lines.push('_None — every planned asset resolves to a file on disk._');
  } else {
    lines.push(
      'These assets are in the catalog but their original is not in the local cache.',
      'They are skipped by the copy step. To include them, let Lightroom finish',
      'downloading (Local Storage must be set to store originals locally), then re-plan.',
      '',
      '| Asset | Capture date | Expected path |',
      '|---|---|---|',
      ...missing
        .slice(0, 100)
        .map((p) => `| \`${p.assetId}\` | ${p.captureDate ?? '—'} | \`${p.sourcePath ?? '—'}\` |`),
    );
    if (missing.length > 100) lines.push('', `_…and ${missing.length - 100} more, all listed in \`export.jsonl\`._`);
  }

  lines.push('');
  return lines.join('\n');
}
