#!/usr/bin/env -S npx tsx
import path from 'node:path';
import { loadConfig, paths } from './config.ts';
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

const command = process.argv[2];
if (command === 'extract-pages') extractPages();
else {
  process.stderr.write('usage: cli.ts extract-pages\n');
  process.exitCode = 1;
}
