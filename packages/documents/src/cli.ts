#!/usr/bin/env -S npx tsx
import path from 'node:path';
import { loadConfig, paths } from './config.ts';
import { ingestHtml } from './html.ts';
import { ingestPages } from './pdf.ts';
import { openDocumentStore, putDocument } from './store.ts';
import { sha256File } from './hash.ts';

/** The scanned documents, and where their images landed. */
const SCANNED = [
  {
    id: 'logbook', slug: 'journal-de-bord', title: 'Journal du bord',
    pdf: 'journal de bord/FunFun-j de bord.pdf',
  },
  {
    id: 'ma-vie', slug: 'ma-vie', title: 'Ma vie',
    pdf: 'ma vie/FunFun ma vie.pdf',
  },
] as const;

function extractPages(): void {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  try {
    for (const doc of SCANNED) {
      const pdfPath = path.join(paths.scans(config), doc.pdf);
      const manifest = path.join(paths.pageImages(config), doc.slug, 'pages.json');
      putDocument(db, {
        id: doc.id, kind: 'handwritten', title: doc.title, author: null,
        sourcePath: doc.pdf, pageCount: null, sha256: sha256File(pdfPath),
      });
      const n = ingestPages(db, doc.id, manifest);
      db.prepare('UPDATE documents SET pageCount = ? WHERE id = ?').run(n, doc.id);
      process.stdout.write(`${doc.id}: ${n} pages\n`);
    }
  } finally {
    db.close();
  }
}

/** The six narrative pages under docs/web_site/1999/, in voyage order. */
const NARRATIVES = [
  { id: 'web/funfun1', title: 'Funiculi Funicula', rel: 'web_site/1999/funfun1.htm' },
  { id: 'web/transat', title: 'La Transat', rel: 'web_site/1999/Transat.htm' },
  { id: 'web/caraibe', title: 'Caraïbes', rel: 'web_site/1999/Caraibe.htm' },
  { id: 'web/trinidad', title: 'Vers Trinidad', rel: 'web_site/1999/VersTrinidad.htm' },
  { id: 'web/venez01', title: 'Venezuela 1', rel: 'web_site/1999/Venez01.htm' },
  { id: 'web/venez02', title: 'Venezuela 2', rel: 'web_site/1999/Venez02.htm' },
] as const;

function ingestWeb(): void {
  const config = loadConfig();
  const db = openDocumentStore(paths.documentsDb(config));
  try {
    let total = 0;
    for (const n of NARRATIVES) {
      const filePath = path.join(paths.scans(config), n.rel);
      const count = ingestHtml(db, { id: n.id, title: n.title, filePath, relPath: n.rel });
      process.stdout.write(`${n.id}: ${count} passages\n`);
      total += count;
    }
    process.stdout.write(`${total} passages from ${NARRATIVES.length} narratives\n`);
  } finally {
    db.close();
  }
}

const command = process.argv[2];
if (command === 'extract-pages') extractPages();
else if (command === 'ingest-web') ingestWeb();
else {
  process.stderr.write('usage: cli.ts extract-pages | ingest-web\n');
  process.exitCode = 1;
}
