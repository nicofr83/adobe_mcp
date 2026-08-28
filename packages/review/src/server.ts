#!/usr/bin/env -S npx tsx
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { appendAnnotation, type Annotation } from '../../dating/src/annotations.ts';
import { albumPhotos, albumsInReview, candidatesFor, evidenceFor } from './data.ts';

const TARGET = process.env['LR_TARGET'] ?? '/Volumes/OWC Envoy Ultra/Pictures/lightroom';
const REPO = process.env['LR_REPO'] ?? path.resolve(import.meta.dirname, '../../..');
const PORT = Number(process.env['REVIEW_PORT'] ?? 4173);

const open = (file: string): Database.Database =>
  new Database(path.join(TARGET, 'work', file), { readonly: true, fileMustExist: true });

// Read-only, all three. dating.db and mcp-index.db are rebuilt from scratch by
// their passes, so a decision written here would not survive the next build.
const stores = {
  dating: open('dating.db'),
  index: open('mcp-index.db'),
  documents: open('documents.db'),
};

const ANNOTATIONS = path.join(REPO, 'data', 'annotations');
// Thumbnails go to the system temp directory, not beside the photographs: the
// originals volume is the one thing this project never writes to.
const THUMBS = path.join(os.tmpdir(), 'adobe-mcp-review-thumbs');
fs.mkdirSync(THUMBS, { recursive: true });

function pathForPhoto(photoId: string): string | null {
  const row = stores.index.prepare('SELECT path FROM photos WHERE cloudAssetId = ?')
    .get(photoId) as { path: string } | undefined;
  return row?.path ?? null;
}

/**
 * A 600px JPEG, made once and kept.
 *
 * These are scans of film and run to several megabytes each; an album of two
 * hundred of them is not a grid a browser will render politely.
 */
async function thumbnail(file: string): Promise<string> {
  const key = crypto.createHash('sha256').update(file).digest('hex').slice(0, 32);
  const out = path.join(THUMBS, `${key}.jpg`);
  if (fs.existsSync(out)) return out;
  await new Promise<void>((resolve, reject) => {
    execFile('sips', ['-Z', '600', '-s', 'format', 'jpeg', file, '--out', out],
      (error) => (error ? reject(error) : resolve()));
  });
  return out;
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function sendFile(res: http.ServerResponse, file: string, type: string): void {
  res.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=3600' });
  fs.createReadStream(file).pipe(res);
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * Writes the stay a person chose for a whole album.
 *
 * The album is the target on purpose. `several-visits` is raised against the
 * album — the boat called at the place twice and this album is one of those
 * calls — so the album is what the decision is about, and the pass reads it
 * back as the window to spread the photographs across. Writing the same choice
 * onto each of a hundred and ten photographs would repeat it without adding
 * anything, and would survive the album's membership changing rather less well.
 */
function writeAlbumStay(albumPath: string, from: string, to: string, note: string): void {
  const at = new Date().toISOString();
  appendAnnotation(ANNOTATIONS, {
    id: `dating_album_${at}`,
    at,
    kind: 'dating',
    target: { type: 'album', id: albumPath },
    value: { from, to },
    ...(note === '' ? {} : { note }),
  });
}

/**
 * Writes one annotation per photograph, even when the gesture was album-wide.
 *
 * The album is the right unit for the HAND — one cause usually holds up a whole
 * album — but the photograph is the unit the dating pass consumes, and a record
 * that names the thing it decided about is the one that survives a re-run when
 * the album's membership has changed underneath it.
 */
function writeDatings(
  photoIds: readonly string[], value: Record<string, unknown>, note: string,
): number {
  const at = new Date().toISOString();
  let written = 0;
  for (const photoId of photoIds) {
    const annotation: Annotation = {
      id: `dating_${photoId}_${at}`,
      at,
      kind: 'dating',
      target: { type: 'photo', id: photoId },
      value,
      ...(note === '' ? {} : { note }),
    };
    appendAnnotation(ANNOTATIONS, annotation);
    written += 1;
  }
  return written;
}

const server = http.createServer((req, res) => {
  void (async (): Promise<void> => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        return sendFile(res, path.join(import.meta.dirname, 'public', 'index.html'), 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && url.pathname === '/api/albums') {
        return send(res, 200, albumsInReview(stores));
      }
      if (req.method === 'GET' && url.pathname === '/api/album') {
        const album = url.searchParams.get('path') ?? '';
        const photos = albumPhotos(stores, album);
        const ids = [...new Set(photos.flatMap((p) => p.proposal?.evidence ?? []))];
        return send(res, 200, {
          album, photos,
          evidence: evidenceFor(stores, ids),
          candidates: candidatesFor(stores, album),
        });
      }
      if (req.method === 'GET' && url.pathname === '/img') {
        const file = pathForPhoto(url.searchParams.get('id') ?? '');
        if (file === null || !fs.existsSync(file)) return send(res, 404, { error: 'no such photo' });
        if (url.searchParams.get('full') === '1') return sendFile(res, file, 'image/jpeg');
        return sendFile(res, await thumbnail(file), 'image/jpeg');
      }
      if (req.method === 'POST' && url.pathname === '/api/stay') {
        const body = await readBody(req) as {
          album?: unknown; from?: unknown; to?: unknown; note?: unknown;
        };
        const { album, from, to } = body;
        if (typeof album !== 'string' || typeof from !== 'string' || typeof to !== 'string') {
          return send(res, 400, { error: 'a chosen stay needs an album and two days' });
        }
        writeAlbumStay(album, from, to, typeof body.note === 'string' ? body.note : '');
        return send(res, 200, { written: 1 });
      }
      if (req.method === 'POST' && url.pathname === '/api/annotation') {
        const body = await readBody(req) as {
          photoIds?: unknown; date?: unknown; latitude?: unknown; longitude?: unknown; note?: unknown;
        };
        const photoIds = Array.isArray(body.photoIds) ? body.photoIds.map(String) : [];
        if (photoIds.length === 0) return send(res, 400, { error: 'no photographs named' });
        const value: Record<string, unknown> = {};
        if (typeof body.date === 'string' && body.date !== '') value['date'] = body.date;
        if (typeof body.latitude === 'number') value['latitude'] = body.latitude;
        if (typeof body.longitude === 'number') value['longitude'] = body.longitude;
        const note = typeof body.note === 'string' ? body.note : '';
        if (Object.keys(value).length === 0 && note === '') {
          return send(res, 400, { error: 'an annotation with neither a value nor a note says nothing' });
        }
        return send(res, 200, { written: writeDatings(photoIds, value, note) });
      }
      if (req.method === 'POST' && url.pathname === '/api/reprocess') {
        // The pass is free and rebuilds every proposal from the stores and the
        // annotations. There is no queue to model and no job state to keep.
        const out = await new Promise<string>((resolve) => {
          execFile('npm', ['run', 'propose-dates'], { cwd: path.join(REPO, 'packages', 'dating') },
            (error, stdout, stderr) => resolve(error ? `${stderr}` : stdout));
        });
        return send(res, 200, { output: out.trim().split('\n').slice(-6).join('\n') });
      }
      return send(res, 404, { error: 'no such route' });
    } catch (error) {
      return send(res, 500, { error: String(error) });
    }
  })();
});

// Loopback only. It reads a private photo library and writes to the one
// irreplaceable directory in the repository; it has no business on a network.
server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`review interface on http://127.0.0.1:${PORT}\n`);
});
