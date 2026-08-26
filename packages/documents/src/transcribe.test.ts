import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDocumentStore, putDocument, putPage, putPassage } from './store.ts';
import { applyReply, pendingPages, recordPass, storedReply, transcribeOne } from './transcribe.ts';
import type { VisionClient } from './vision.ts';

let dir: string;
let db: ReturnType<typeof openDocumentStore>;
let imagesRoot: string;

const seedPage = (id: string, ordinal: number, documentId = 'logbook'): void => {
  const rel = `d/${id.replace('/', '-')}.jpg`;
  fs.mkdirSync(path.join(imagesRoot, 'd'), { recursive: true });
  fs.writeFileSync(path.join(imagesRoot, rel), Buffer.from([0xff, 0xd8, 0xff]));
  putPage(db, { id, documentId, ordinal, imagePath: rel, width: 792, height: 1304, rotation: 0 });
};

/** A second document, so a filter has something to exclude. */
const seedOtherDocument = (): void => {
  putDocument(db, {
    id: 'ma-vie', kind: 'handwritten', title: 'y', author: null,
    sourcePath: 'y.pdf', pageCount: 1, sha256: 'b',
  });
  seedPage('ma-vie/p001', 1, 'ma-vie');
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcribe-test-'));
  imagesRoot = path.join(dir, 'pages');
  db = openDocumentStore(path.join(dir, 'documents.db'));
  putDocument(db, {
    id: 'logbook', kind: 'handwritten', title: 'x', author: null,
    sourcePath: 'x.pdf', pageCount: 2, sha256: 'a',
  });
  seedPage('logbook/p001', 1);
  seedPage('logbook/p002', 2);
});
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const client = (reply: string): VisionClient => ({ send: async () => reply });

/** Captures what was actually asked of the model. */
const spy = (reply: string): { client: VisionClient; seen: { effort?: string }[] } => {
  const seen: { effort?: string }[] = [];
  return { seen, client: { send: async (r) => { seen.push(r); return reply; } } };
};

describe('a table page that cannot be dated', () => {
  it('fails the page instead of recording it read-and-empty', async () => {
    // 20 rows read off page 3, no year anywhere in the reply, every row dropped
    // downstream. Recorded as an attempted pass, the page would never come back
    // — read once, paid for once, lost silently.
    const reply = JSON.stringify({
      columns: ['Date Heure', 'Position', 'Remarques'],
      rows: [{ 'Date Heure': '9/7 13h20', Position: 'Port Alcantara', Remarques: 'Départ' }],
    });
    const outcome = await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table', client: client(reply), imagesRoot,
    });
    expect(outcome.error).toMatch(/none could be dated/u);
    expect(pendingPages(db, 'table').map((p) => p.id)).toContain('logbook/p001');
  });

  it('dates the page from the year the model read elsewhere on it', async () => {
    const reply = JSON.stringify({
      year: 1998,
      columns: ['Date Heure', 'Position', 'Remarques'],
      rows: [{ 'Date Heure': '9/7 13h20', Position: '14.25N 41.55W', Remarques: 'Départ' }],
    });
    const outcome = await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table', client: client(reply), imagesRoot,
    });
    expect(outcome).toMatchObject({ stored: 1 });
    expect(db.prepare('SELECT date FROM log_entries').get()).toEqual({ date: '1998-07-09' });
  });
});

describe('effort per mode', () => {
  it('buys less thinking for the ruled table, where medium reads it just as well', async () => {
    // Measured on logbook p024: default effort spent 10 177 thinking tokens and
    // cost $0.336; medium spent none, returned the same 30 rows, and cost $0.084.
    const { client: c, seen } = spy(JSON.stringify({ columns: ['Date'], rows: [] }));
    await transcribeOne(db, pendingPages(db, 'table')[0]!, { mode: 'table', client: c, imagesRoot });
    expect(seen[0]?.effort).toBe('medium');
  });

  it('leaves prose at the model default, because medium invents what it cannot read', async () => {
    // Same page at medium turned an unreadable speech bubble into `ON A VU CA MI
    // ROUTE`, where default effort marked it `[illisible:2mots]`. A guess is
    // worse than a gap in a family's own record.
    const { client: c, seen } = spy(JSON.stringify({ dateFrom: '1999-12-04', paragraphs: [] }));
    await transcribeOne(db, pendingPages(db, 'prose')[0]!, { mode: 'prose', client: c, imagesRoot });
    expect(seen[0]).not.toHaveProperty('effort');
  });

  it('honours an explicit effort over the per-mode default', async () => {
    const { client: c, seen } = spy(JSON.stringify({ columns: ['Date'], rows: [] }));
    await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table', client: c, imagesRoot, effort: 'high',
    });
    expect(seen[0]?.effort).toBe('high');
  });
});

describe('pendingPages', () => {
  it('lists every page before anything is transcribed', () => {
    expect(pendingPages(db, 'prose').map((p) => p.id)).toEqual(['logbook/p001', 'logbook/p002']);
  });

  it('skips a page already attempted, so a killed run resumes', () => {
    recordPass(db, 'logbook/p001', 'prose', 3, 0);
    expect(pendingPages(db, 'prose').map((p) => p.id)).toEqual(['logbook/p002']);
  });

  it('does not re-offer a page that legitimately yielded nothing', () => {
    // Some pages carry nothing for a mode: a spread of pasted tickets and
    // photographs has no ruled table. Keying resume on rows rather than on the
    // attempt would re-transcribe those on every run, paying the API each time
    // and never converging.
    recordPass(db, 'logbook/p001', 'prose', 0, 0);
    expect(pendingPages(db, 'prose').map((p) => p.id)).toEqual(['logbook/p002']);
  });

  it('tracks the two modes separately', () => {
    // A table page usually has no free prose and vice versa, so attempting one
    // mode must not mark the other done.
    recordPass(db, 'logbook/p001', 'table', 25, 0);
    expect(pendingPages(db, 'prose').map((p) => p.id)).toEqual(['logbook/p001', 'logbook/p002']);
    expect(pendingPages(db, 'table').map((p) => p.id)).toEqual(['logbook/p002']);
  });

  it('re-lists everything when forced', () => {
    recordPass(db, 'logbook/p001', 'prose', 3, 0);
    expect(pendingPages(db, 'prose', true)).toHaveLength(2);
  });

  it('lists both documents when none is named', () => {
    seedOtherDocument();
    expect(pendingPages(db, 'table').map((p) => p.id)).toEqual([
      'logbook/p001', 'logbook/p002', 'ma-vie/p001',
    ]);
  });

  it('narrows to one document when one is named', () => {
    // The ruled table is in the logbook alone. Sending the 103 pages of `ma vie`
    // to the table prompt costs about $3.60 and can only return zero rows.
    seedOtherDocument();
    expect(pendingPages(db, 'table', false, 'logbook').map((p) => p.id)).toEqual([
      'logbook/p001', 'logbook/p002',
    ]);
  });

  it('narrows to one document while forced, rather than ignoring the filter', () => {
    seedOtherDocument();
    recordPass(db, 'logbook/p001', 'table', 25, 0);
    expect(pendingPages(db, 'table', true, 'logbook').map((p) => p.id)).toEqual([
      'logbook/p001', 'logbook/p002',
    ]);
  });
});

describe('transcribeOne', () => {
  it('stores one passage per paragraph, with the page date', async () => {
    const reply = JSON.stringify({
      dateFrom: '1999-08-04',
      paragraphs: ['Nicolas a ramené la voiture', 'Déjeuner au Port'],
    });
    const outcome = await transcribeOne(db, pendingPages(db, 'prose')[0]!, {
      mode: 'prose', client: client(reply), imagesRoot,
    });
    expect(outcome).toMatchObject({ pageId: 'logbook/p001', stored: 2, illegible: 0 });
    const rows = db.prepare('SELECT text, dateFrom FROM passages ORDER BY ordinal').all();
    expect(rows).toEqual([
      { text: 'Nicolas a ramené la voiture', dateFrom: '1999-08-04' },
      { text: 'Déjeuner au Port', dateFrom: '1999-08-04' },
    ]);
  });

  it('marks a page carrying illegible spans as uncertain', async () => {
    const reply = JSON.stringify({ dateFrom: null, paragraphs: ['Départ [illisible:2mots] Cascais'] });
    const outcome = await transcribeOne(db, pendingPages(db, 'prose')[0]!, {
      mode: 'prose', client: client(reply), imagesRoot,
    });
    expect(outcome.illegible).toBe(1);
    const row = db.prepare('SELECT confidence FROM passages').get();
    expect(row).toEqual({ confidence: 'uncertain' });
  });

  it('records a failure and moves on rather than aborting the run', async () => {
    const failing: VisionClient = { send: async () => { throw new Error('overloaded'); } };
    const outcome = await transcribeOne(db, pendingPages(db, 'prose')[0]!, {
      mode: 'prose', client: failing, imagesRoot,
    });
    expect(outcome).toMatchObject({ pageId: 'logbook/p001', stored: 0 });
    expect(outcome.error).toMatch(/overloaded/u);
    // A FAILED call records no pass, so pendingPages still offers it and a
    // re-run retries it — unlike a page that succeeded with nothing to say.
    expect(pendingPages(db, 'prose').map((p) => p.id)).toContain('logbook/p001');
    const passes = db.prepare('SELECT COUNT(*) n FROM page_passes').get() as { n: number };
    expect(passes.n).toBe(0);
  });

  it('stores log entries and refreshes the page span in table mode', async () => {
    const reply = JSON.stringify({
      columns: ['Date', 'Position', 'Remarques'],
      rows: [
        { Date: '4/12/99 0:00', Position: '14.25N 41.55W', Remarques: 'Nuit belle' },
        { Date: '4/12/99 3:00', Position: '14.28N 42.11W', Remarques: 'grain' },
      ],
    });
    const outcome = await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table', client: client(reply), imagesRoot,
    });
    expect(outcome.stored).toBe(2);
    const page = db.prepare('SELECT startAt, endAt FROM pages WHERE id = ?').get('logbook/p001');
    expect(page).toEqual({ startAt: '1999-12-04T00:00', endAt: '1999-12-04T03:00' });
  });

  it('reports a fix no boat could have sailed to, without discarding it', async () => {
    // A flag asks. The row is still stored, because the check cannot know
    // whether the position, the time or a missing neighbour is at fault.
    const reply = JSON.stringify({
      columns: ['Date', 'Position'],
      rows: [
        { Date: '4/12/99 0:00', Position: '14.25N 41.55W' },
        { Date: '4/12/99 1:00', Position: '14.30N 44.00W' },
      ],
    });
    const outcome = await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table', client: client(reply), imagesRoot,
    });
    expect(outcome.stored).toBe(2);
    expect(outcome.flags).toHaveLength(1);
    expect(outcome.flags[0]?.knots).toBeGreaterThan(15);
  });

  // Addendum (Task 10 review, R23): ids are `<pageId>/<n>`, so an upsert alone
  // leaves the tail of a bigger prior run behind. Store N rows, re-store the
  // same page with fewer, and check the tail is actually gone — not just that
  // the reported count shrank, which an orphan would not affect either way.
  it('drops the tail of passages when a re-run returns fewer paragraphs (prose)', async () => {
    const page = pendingPages(db, 'prose')[0]!;
    const first = JSON.stringify({
      dateFrom: '1999-08-04',
      paragraphs: ['Un', 'Deux', 'Trois'],
    });
    const before = await transcribeOne(db, page, { mode: 'prose', client: client(first), imagesRoot });
    expect(before.stored).toBe(3);

    const second = JSON.stringify({ dateFrom: '1999-08-04', paragraphs: ['Un seul'] });
    const after = await transcribeOne(db, page, { mode: 'prose', client: client(second), imagesRoot });
    expect(after.stored).toBe(1);

    const rows = db.prepare('SELECT text FROM passages WHERE pageId = ? ORDER BY ordinal')
      .all(page.id) as { text: string }[];
    expect(rows).toEqual([{ text: 'Un seul' }]);
    expect(db.prepare('SELECT id FROM passages WHERE id = ?').get(`${page.id}/003`)).toBeUndefined();
  });

  it('drops the tail of log entries and its stale span when a re-run returns fewer rows (table)', async () => {
    const page = pendingPages(db, 'table')[0]!;
    const first = JSON.stringify({
      columns: ['Date', 'Position'],
      rows: [
        { Date: '4/12/99 0:00', Position: '14.25N 41.55W' },
        { Date: '4/12/99 1:00', Position: '14.28N 42.11W' },
        { Date: '4/12/99 2:00', Position: '14.30N 42.40W' },
      ],
    });
    const before = await transcribeOne(db, page, { mode: 'table', client: client(first), imagesRoot });
    expect(before.stored).toBe(3);

    const second = JSON.stringify({
      columns: ['Date', 'Position'],
      rows: [{ Date: '4/12/99 0:00', Position: '14.25N 41.55W' }],
    });
    const after = await transcribeOne(db, page, { mode: 'table', client: client(second), imagesRoot });
    expect(after.stored).toBe(1);

    const rows = db.prepare('SELECT id FROM log_entries WHERE pageId = ?').all(page.id);
    expect(rows).toEqual([{ id: `${page.id}/001` }]);
    // A surviving 3rd-row fix would pull endAt on to 02:00, a page it no longer covers.
    const span = db.prepare('SELECT startAt, endAt FROM pages WHERE id = ?').get(page.id);
    expect(span).toEqual({ startAt: '1999-12-04T00:00', endAt: '1999-12-04T00:00' });
  });
});

describe('the model reply is kept', () => {
  it('stores what the model said, so a parser fix costs nothing to re-apply', async () => {
    // Every parser bug found so far — the merged `Date Heure` heading, the
    // missing year, the 18th month — was found after the page had been read and
    // paid for. Without the reply on disk, each fix means buying all 155 pages
    // again.
    const reply = JSON.stringify({ dateFrom: '1999-12-04', paragraphs: ['Départ'] });
    await transcribeOne(db, pendingPages(db, 'prose')[0]!, {
      mode: 'prose', client: client(reply), imagesRoot,
    });
    expect(storedReply(db, 'logbook/p001', 'prose')).toBe(reply);
  });

  it('keeps the reply even when the parse of it fails', async () => {
    // This is the case that matters: an unparseable reply is exactly the one a
    // later parser will handle, and exactly the one worth not paying for twice.
    const reply = JSON.stringify({
      columns: ['Date', 'Position'],
      rows: [{ Date: '9/7 13h20', Position: '14.25N 41.55W' }],
    });
    const outcome = await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table', client: client(reply), imagesRoot,
    });
    expect(outcome.error).toBeDefined();
    expect(storedReply(db, 'logbook/p001', 'table')).toBe(reply);
  });

  it('has nothing for a page never sent', () => {
    expect(storedReply(db, 'logbook/p002', 'prose')).toBeNull();
  });
});

describe('applyReply', () => {
  it('re-reads a stored reply with the current parser, without asking the model', async () => {
    // A page read under a parser that could not handle its header should be
    // recoverable by fixing the parser, not by buying the page again.
    const reply = JSON.stringify({
      year: 1998,
      columns: ['Date Heure', 'Position', 'Remarques'],
      rows: [{ 'Date Heure': '9/7 13h20', Position: '14.25N 41.55W', Remarques: 'Départ' }],
    });
    await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table', client: client(reply), imagesRoot,
    });
    db.prepare('DELETE FROM log_entries').run();

    const outcome = applyReply(db, 'logbook/p001', 'table', reply);
    expect(outcome.stored).toBe(1);
    expect(db.prepare('SELECT date FROM log_entries').get()).toEqual({ date: '1998-07-09' });
  });

  it('reports the failure rather than throwing, so one bad page does not end a re-parse', () => {
    const outcome = applyReply(db, 'logbook/p001', 'table', 'not json at all');
    expect(outcome.error).toMatch(/not JSON/u);
    expect(outcome.stored).toBe(0);
  });
});

describe('a page whose year is only on the page before it', () => {
  it('takes the year from the last dated entry of an earlier page', async () => {
    // Page 21 reads 27 ruled lines and writes the year on none of them. The
    // logbook is chronological and page 20 ends in November 1999, so the year is
    // not in doubt — it is just not on this sheet of paper.
    seedPage('logbook/p003', 3);
    await transcribeOne(db, { id: 'logbook/p001', documentId: 'logbook', imagePath: 'd/logbook-p001.jpg' }, {
      mode: 'table',
      client: client(JSON.stringify({
        year: 1999,
        columns: ['Date', 'Position'],
        rows: [{ Date: '5/11/99', Position: '14.25N 41.55W' }],
      })),
      imagesRoot,
    });

    const outcome = await transcribeOne(db, { id: 'logbook/p003', documentId: 'logbook', imagePath: 'd/logbook-p003.jpg' }, {
      mode: 'table',
      client: client(JSON.stringify({
        columns: ['Date', 'Position'],
        rows: [{ Date: '12/11', Position: '14.30N 42.00W' }],
      })),
      imagesRoot,
    });
    expect(outcome.stored).toBe(1);
    expect(db.prepare("SELECT date FROM log_entries WHERE pageId = 'logbook/p003'").get())
      .toEqual({ date: '1999-11-12' });
  });

  it('still fails when no earlier page has been dated either', async () => {
    const outcome = await transcribeOne(db, pendingPages(db, 'table')[0]!, {
      mode: 'table',
      client: client(JSON.stringify({
        columns: ['Date', 'Position'],
        rows: [{ Date: '12/11', Position: '14.30N 42.00W' }],
      })),
      imagesRoot,
    });
    expect(outcome.error).toMatch(/none could be dated/u);
  });
});

describe('a continuation page, where no line carries a day', () => {
  it('starts from the day the previous page ended on', async () => {
    // Pages 25 and 49 fill their date column with times alone — 16.00, 16.45 —
    // because they continue the day the sheet before them opened. Knowing the
    // year is not enough: with no day anywhere on the page, every row was
    // dropped and 46 transcribed lines went nowhere.
    seedPage('logbook/p003', 3);
    await transcribeOne(db, { id: 'logbook/p001', documentId: 'logbook', imagePath: 'd/logbook-p001.jpg' }, {
      mode: 'table',
      client: client(JSON.stringify({
        year: 1999, columns: ['Date', 'Position'],
        rows: [{ Date: '4/12/99 0.00', Position: '14.25N 41.55W' }],
      })),
      imagesRoot,
    });

    const outcome = await transcribeOne(db, { id: 'logbook/p003', documentId: 'logbook', imagePath: 'd/logbook-p003.jpg' }, {
      mode: 'table',
      client: client(JSON.stringify({
        columns: ['Date', 'Position'],
        rows: [{ Date: '16.00', Position: '15.25N 48.32W' }, { Date: '16.45', Position: '15.26N 48.35W' }],
      })),
      imagesRoot,
    });
    expect(outcome.stored).toBe(2);
    expect(db.prepare("SELECT DISTINCT date FROM log_entries WHERE pageId='logbook/p003'").all())
      .toEqual([{ date: '1999-12-04' }]);
  });
});

describe('a continuation page, when an earlier page jumped forward', () => {
  it('continues the page before it, not the latest date in the whole document', async () => {
    // Page 27 carries a December 2002 cell, page 28 ends in January 2000, and
    // page 29 opens with times alone. Taking the maximum over every earlier
    // page handed page 29 the December date — fifteen sheets and two years
    // away — and page 29 then seeded the pages after it in turn. 45 entries
    // across seven pages came out 2002-12-24, a date written on none of them.
    seedPage('logbook/p003', 3);
    await transcribeOne(db, { id: 'logbook/p001', documentId: 'logbook', imagePath: 'd/logbook-p001.jpg' }, {
      mode: 'table',
      client: client(JSON.stringify({
        year: 2002, columns: ['Date', 'Position'],
        rows: [{ Date: '24/12', Position: '16.30N 61.60W' }],
      })),
      imagesRoot,
    });
    await transcribeOne(db, { id: 'logbook/p002', documentId: 'logbook', imagePath: 'd/logbook-p002.jpg' }, {
      mode: 'table',
      client: client(JSON.stringify({
        year: 2000, columns: ['Date', 'Position'],
        rows: [{ Date: '20/1', Position: '17.02N 61.45W' }],
      })),
      imagesRoot,
    });

    const outcome = await transcribeOne(db, { id: 'logbook/p003', documentId: 'logbook', imagePath: 'd/logbook-p003.jpg' }, {
      mode: 'table',
      client: client(JSON.stringify({
        columns: ['Date', 'Position'],
        rows: [{ Date: '11.38', Position: '17.05N 61.50W' }],
      })),
      imagesRoot,
    });
    expect(outcome.stored).toBe(1);
    expect(db.prepare("SELECT date FROM log_entries WHERE pageId = 'logbook/p003'").get())
      .toEqual({ date: '2000-01-20' });
  });
});
