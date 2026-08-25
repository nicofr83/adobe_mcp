import { describe, expect, it } from 'vitest';
import { PROSE_PROMPT, countIllegible, parseProseReply } from './prose.ts';

describe('PROSE_PROMPT', () => {
  it('demands a marker instead of a guess', () => {
    // A guess that reads well is worse than a marked hole: nothing downstream
    // can tell it from a real reading, and on a document nobody can re-derive,
    // a confident invention is permanent.
    expect(PROSE_PROMPT).toContain('[illisible');
    expect(PROSE_PROMPT.toLowerCase()).toContain('never guess');
  });

  it('warns that the page may be rotated or a spread', () => {
    expect(PROSE_PROMPT.toLowerCase()).toContain('rotated');
    expect(PROSE_PROMPT.toLowerCase()).toContain('spread');
  });

  it('asks for handwritten captions on pages that are otherwise all pasted images', () => {
    // Logbook p031 is postcards and a printed map with six handwritten captions
    // and a date. Those captions are the page's whole content — and a date
    // beside a place name is exactly what the dating pass brackets against.
    expect(PROSE_PROMPT.toLowerCase()).toContain('caption');
    expect(PROSE_PROMPT).toContain('handwriting');
  });
});

describe('parseProseReply', () => {
  it('reads the JSON the prompt asks for', () => {
    const reply = JSON.stringify({
      dateFrom: '1999-08-04',
      paragraphs: ['Nicolas a ramené ce matin la voiture Scénic', 'Déjeuner au Port'],
    });
    expect(parseProseReply(reply)).toEqual({
      dateFrom: '1999-08-04',
      paragraphs: ['Nicolas a ramené ce matin la voiture Scénic', 'Déjeuner au Port'],
      illegible: 0,
    });
  });

  it('tolerates the fenced code block a model tends to wrap JSON in', () => {
    const reply = '```json\n{"dateFrom":null,"paragraphs":["un"]}\n```';
    expect(parseProseReply(reply).paragraphs).toEqual(['un']);
  });

  it('counts illegible markers so a page can be triaged', () => {
    const reply = JSON.stringify({
      dateFrom: null,
      paragraphs: ['Départ [illisible:2mots] vers Cascais', 'RAS [illisible:1mot]'],
    });
    expect(parseProseReply(reply).illegible).toBe(2);
  });

  it('throws on a reply that is not JSON, rather than storing prose as one blob', () => {
    expect(() => parseProseReply('Mercredi 4 Août 99. Nicolas a ramené...'))
      .toThrow(/not JSON/u);
  });

  it('rejects a date that is not ISO, which a model will offer in French', () => {
    const reply = JSON.stringify({ dateFrom: '4 août 1999', paragraphs: ['x'] });
    expect(() => parseProseReply(reply)).toThrow(/ISO/u);
  });

  it('rejects a nested object in paragraphs instead of coercing it to "[object Object]"', () => {
    const reply = JSON.stringify({ dateFrom: null, paragraphs: ['ok', { a: 1 }] });
    expect(() => parseProseReply(reply)).toThrow(/paragraphs\[1\]/u);
  });

  it('rejects a null in paragraphs, indistinguishable once coerced from a page whose text is literally "null"', () => {
    const reply = JSON.stringify({ dateFrom: null, paragraphs: ['ok', null] });
    expect(() => parseProseReply(reply)).toThrow(/paragraphs\[1\]/u);
  });

  it('rejects a number in paragraphs', () => {
    const reply = JSON.stringify({ dateFrom: null, paragraphs: [42] });
    expect(() => parseProseReply(reply)).toThrow(/paragraphs\[0\]/u);
  });

  it('still parses a well-formed array of strings exactly as before', () => {
    const reply = JSON.stringify({ dateFrom: '2000-01-01', paragraphs: ['a', 'b'] });
    expect(parseProseReply(reply)).toEqual({
      dateFrom: '2000-01-01',
      paragraphs: ['a', 'b'],
      illegible: 0,
    });
  });
});

describe('countIllegible', () => {
  it('counts every marker shape the prompt permits', () => {
    expect(countIllegible('a [illisible:1mot] b [illisible:3mots] c [illisible]')).toBe(3);
  });
});
