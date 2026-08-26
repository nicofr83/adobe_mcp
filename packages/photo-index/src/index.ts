#!/usr/bin/env -S npx tsx
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { rejectUnknownFilters } from './tools/filters.ts';
import { loadConfig, paths } from './config.ts';
import { findDuplicates } from './content/duplicates.ts';
import { ensureIndex } from './index/build.ts';
import { renderImage } from './tools/image.ts';
import {
  getPhoto, listAlbums, listGroups, listPeople, listPlaces, searchPhotos, stats, timeline,
  type SearchArgs,
} from './tools/queries.ts';

const config = loadConfig();
const db = ensureIndex(config);

const server = new McpServer({ name: 'adobe-lightroom', version: '0.1.0' });

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
});

const searchShape = {
  text: z.string().optional().describe('Free text over path, outing, album, place, people, tags, title, description, dominant colour and text read out of the image'),
  inImage: z.string().optional().describe('Text read out of the image itself by OCR, and nothing else — not the album, not the title, not the dominant colour. 7 785 photos carry some. Use this rather than `text` when the words must be IN the picture: `text: "recette"` returns 745 photos because they sit in a folder named Recettes, `inImage: "recette"` returns the 69 that show the word.'),
  year: z.number().int().optional(),
  month: z.number().int().min(1).max(12).optional(),
  dateFrom: z.string().optional().describe('ISO date, inclusive'),
  dateTo: z.string().optional().describe('ISO date, inclusive'),
  group: z.string().optional().describe('Outing name, taken from the album folder after its date'),
  album: z.string().optional().describe('Album path, e.g. "2015/2015-12-30 zoo"'),
  person: z.string().optional().describe('Named person appearing in the photo'),
  city: z.string().optional(),
  country: z.string().optional(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional()
    .describe('[south, west, north, east]'),
  camera: z.string().optional(),
  lens: z.string().optional(),
  isoMin: z.number().optional(),
  isoMax: z.number().optional(),
  ratingMin: z.number().int().min(0).max(5).optional(),
  flag: z.enum(['pick', 'reject']).optional(),
  tag: z.string().optional().describe('Keyword or Adobe auto-tag'),
  tagConfidenceMin: z.number().int().min(0).max(100).optional()
    .describe('Minimum auto-tag confidence, 48-98 in this library'),
  aestheticsMin: z.number().int().optional().describe('Adobe aesthetics score'),
  format: z.string().optional(),
  hasFaces: z.boolean().optional(),
  hasGps: z.boolean().optional(),
  doubt: z.enum([
    'any', 'none',
    'not-a-stay', 'album-not-in-logbook', 'no-place-in-name', 'out-of-logbook-period',
  ]).optional().describe(
    'Photographs the dating pass could not date, by the reason it gave. ' +
    'About the pass, not the camera: hasGps false means no position was recorded, ' +
    'doubt album-not-in-logbook means the logbook never names the place.',
  ),
  limit: z.number().int().min(1).max(200).optional(),
  offset: z.number().int().min(0).optional(),
  sort: z.enum(['date', 'rating', 'aesthetics', 'path']).optional(),
};

server.tool(
  'search_photos',
  'Search the Lightroom library. Combine any filters: text, text read out of the image (OCR), date, outing, album, person, place, camera, rating, keyword or auto-tag. Returns paged summaries with the file path.',
  searchShape,
  async (args) => {
    const bad = rejectUnknownFilters(args, searchShape, 'search_photos');
    if (bad !== null) return { content: [{ type: 'text' as const, text: bad }], isError: true };
    return json(searchPhotos(db, args as SearchArgs));
  },
);

server.tool(
  'get_photo',
  'Everything the library knows about one photo: dates, place, camera, develop state, named faces with their boxes, keywords, auto-tags with confidence, and every album it belongs to.',
  { id: z.number().int().describe('Photo id from search_photos') },
  async ({ id }) => {
    const photo = getPhoto(db, id);
    return photo === null
      ? { content: [{ type: 'text' as const, text: `No photo with id ${id}` }], isError: true }
      : json(photo);
  },
);

server.tool(
  'get_image',
  'Returns a downscaled render of a photo so it can be looked at. Never the original. Video has no still to render; use the path instead.',
  {
    id: z.number().int(),
    maxEdge: z.number().int().min(64).max(2048).optional().describe('Longest edge in pixels, default 1024'),
  },
  async ({ id, maxEdge }) => {
    const row = db.prepare<[number], { path: string }>('SELECT path FROM photos WHERE id = ?').get(id);
    if (!row) return { content: [{ type: 'text' as const, text: `No photo with id ${id}` }], isError: true };
    try {
      const image = await renderImage(
        row.path, maxEdge ?? 1024, paths.previewCache(config),
        paths.rawDecoded(config), path.join(config.targetRoot, 'originals'),
      );
      return { content: [{ type: 'image' as const, data: image.base64, mimeType: image.mimeType }] };
    } catch (error) {
      return {
        content: [{ type: 'text' as const, text: `${String(error)}\npath: ${row.path}` }],
        isError: true,
      };
    }
  },
);

server.tool(
  'list_people',
  'Named people in the library, with how many photos each appears in.',
  { q: z.string().optional(), limit: z.number().int().min(1).max(500).optional() },
  async ({ q, limit }) => json(listPeople(db, q, limit ?? 100)),
);

server.tool(
  'list_albums',
  'The album tree as it exists on disk, with the outing name and date parsed from each folder.',
  { set: z.string().optional().describe('Parent folder name'), year: z.number().int().optional() },
  async ({ set, year }) => json(listAlbums(db, set, year)),
);

server.tool(
  'list_groups',
  'Distinct outings — the part of an album folder name that follows its date — with photo counts and year ranges.',
  { year: z.number().int().optional() },
  async ({ year }) => json(listGroups(db, year)),
);

server.tool(
  'list_places',
  'Places the library knows, from Adobe reverse geocoding.',
  { level: z.enum(['city', 'state', 'country']) },
  async ({ level }) => json(listPlaces(db, level)),
);

server.tool(
  'stats',
  'Counts grouped by year, camera, lens, country, outing, format or person. "duplicates" lists files sharing a sha256.',
  { by: z.enum(['year', 'camera', 'lens', 'country', 'group', 'format', 'person', 'duplicates']) },
  async ({ by }) => json(stats(db, by)),
);

const timelineShape = { granularity: z.enum(['year', 'month']), ...searchShape };

server.tool(
  'timeline',
  'Photo counts per year or per month, accepting the same filters as search_photos.',
  timelineShape,
  async ({ granularity, ...args }) => {
    const bad = rejectUnknownFilters({ granularity, ...args }, timelineShape, 'timeline');
    if (bad !== null) return { content: [{ type: 'text' as const, text: bad }], isError: true };
    return json(timeline(db, granularity, args as SearchArgs));
  },
);

server.tool(
  'find_duplicates',
  'Finds photos that look the same. Distance 0 is identical framing; 5 still catches a burst.',
  {
    maxDistance: z.number().int().min(0).max(20).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  },
  async (args) =>
    json(findDuplicates(db, paths.contentDb(config), args.maxDistance ?? 0, args.limit ?? 50)),
);

await server.connect(new StdioServerTransport());
