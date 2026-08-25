export const PROSE_PROMPT = `You are transcribing a page from a French family's
handwritten diary, kept aboard a sailing boat between 1998 and 2003.

Transcribe the handwritten prose on this page, verbatim, preserving the original
spelling and punctuation including any mistakes.

Rules:

1. NEVER guess a word. Where you cannot read something, write a marker in place:
   [illisible:1mot] for one word, [illisible:3mots] for three, [illisible] for a
   longer stretch. A plausible guess is worse than a marked hole, because nobody
   downstream can tell your guess from a real reading.
2. The image may be a SPREAD of two leaves, one above the other, separated by a
   spiral binding. Transcribe both, in reading order.
3. The image may be ROTATED. Read it whichever way up the writing runs.
4. Some pages carry a ruled table of navigation data. IGNORE it here; another
   pass handles it. Transcribe only free prose.
5. Pasted-in items — tickets, cards, printed clippings, postcards, maps — are
   not the diary. Do NOT transcribe their printed text. But DO transcribe any
   handwriting around or on them: captions naming a place or a person, a date
   written beside a photograph, a note in a margin.

   Some pages are ENTIRELY pasted images with handwritten captions and no other
   text. Those captions are the whole content of the page and are exactly what
   is wanted — a page reading "le 2.3.2000 / Little Jost Van Dyke / Trellis Bay
   - Beef Island / Peter Island - Deadman's Bay" must come back with those four
   lines, not as an empty page.
6. If the page carries a date heading, report it as ISO (YYYY-MM-DD). Years are
   written as two digits: 99 is 1999, 02 is 2002. If there is no date heading,
   report null.

Reply with JSON and nothing else:

{"dateFrom": "1999-08-04" or null,
 "paragraphs": ["first paragraph", "second paragraph"]}`;

export interface ProseResult {
  readonly dateFrom: string | null;
  readonly paragraphs: readonly string[];
  readonly illegible: number;
}

const ILLEGIBLE = /\[illisible(?::\d+mots?)?\]/gu;

/** How much of a page the model could not read — the triage signal for review. */
export function countIllegible(text: string): number {
  return text.match(ILLEGIBLE)?.length ?? 0;
}

/** Strips the ```json fence a model wraps JSON in when it is being helpful. */
function unfence(reply: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?\s*```\s*$/u.exec(reply);
  return (fenced?.[1] ?? reply).trim();
}

export function parseProseReply(reply: string): ProseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(unfence(reply));
  } catch {
    throw new Error(`reply is not JSON: ${reply.slice(0, 120)}`);
  }
  const obj = raw as { dateFrom?: unknown; paragraphs?: unknown };
  if (!Array.isArray(obj.paragraphs)) throw new Error('reply has no paragraphs array');
  obj.paragraphs.forEach((p: unknown, i: number) => {
    if (typeof p !== 'string') {
      const type = p === null ? 'null' : Array.isArray(p) ? 'array' : typeof p;
      throw new Error(`paragraphs[${i}] is not a string, got ${type}: ${JSON.stringify(p)}`);
    }
  });
  const paragraphs = (obj.paragraphs as string[]).map((p) => p.trim()).filter((p) => p.length > 0);

  let dateFrom: string | null = null;
  if (typeof obj.dateFrom === 'string' && obj.dateFrom.length > 0) {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(obj.dateFrom)) {
      throw new Error(`dateFrom is not ISO: ${obj.dateFrom}`);
    }
    dateFrom = obj.dateFrom;
  }
  return {
    dateFrom,
    paragraphs,
    illegible: paragraphs.reduce((n, p) => n + countIllegible(p), 0),
  };
}
