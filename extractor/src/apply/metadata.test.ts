import { describe, expect, it } from 'vitest';
import { extractMetadata, type ExtractOptions } from './metadata.ts';

const opts = (over: Partial<ExtractOptions> = {}): ExtractOptions => ({
  albumPaths: [], faceNames: new Map(), autoTagThreshold: 70, ...over,
});

describe('extractMetadata', () => {
  it('reads the rating out of the per-user map', () => {
    const doc = { ratings: { user1: { date: 'x', rating: 3 } } };
    expect(extractMetadata(doc, opts()).rating).toBe(3);
  });

  it('keeps a zero rating distinct from no rating', () => {
    expect(extractMetadata({ ratings: { u: { rating: 0 } } }, opts()).rating).toBe(0);
    expect(extractMetadata({}, opts()).rating).toBeNull();
  });

  it('reads pick and reject but treats unflagged as no flag', () => {
    expect(extractMetadata({ reviews: { u: { flag: 'pick' } } }, opts()).flag).toBe('pick');
    expect(extractMetadata({ reviews: { u: { flag: 'reject' } } }, opts()).flag).toBe('reject');
    expect(extractMetadata({ reviews: { u: { flag: 'unflagged' } } }, opts()).flag).toBeNull();
  });

  it('reads dc.subject, which is a map rather than a list', () => {
    const doc = { xmp: { dc: { subject: { 'mariage damien': true, plage: true } } } };
    expect(extractMetadata(doc, opts()).keywords).toEqual(['mariage damien', 'plage']);
  });

  it('drops auto-tags below the confidence threshold', () => {
    const doc = { autoTags: { tags: { beach: 85, blurry: 52 } } };
    const meta = extractMetadata(doc, opts({ autoTagThreshold: 70 }));
    expect(meta.keywords).toEqual(['beach']);
    expect(meta.hierarchicalKeywords).toContain('AI|beach');
    expect(meta.hierarchicalKeywords).not.toContain('AI|blurry');
  });

  it('turns album paths into hierarchical keywords', () => {
    const meta = extractMetadata({}, opts({ albumPaths: ['2015/zoo', 'all pics'] }));
    expect(meta.hierarchicalKeywords).toContain('Albums|2015|zoo');
    expect(meta.hierarchicalKeywords).toContain('Albums|all pics');
  });

  it('records a flag as a keyword, since XMP has no flag field', () => {
    const meta = extractMetadata({ reviews: { u: { flag: 'pick' } } }, opts());
    expect(meta.hierarchicalKeywords).toContain('Flag|Pick');
  });

  it('keeps only face regions whose face id resolves to a name', () => {
    const doc = {
      xmp: {
        'mwg-rs': {
          Regions: {
            AppliedToDimensions: { w: 4032, h: 3024, unit: 'pixel' },
            RegionList: {
              'face-known': { Type: 'Face', Area: { x: 0.3, y: 0.4, w: 0.1, h: 0.2, unit: 'normalized' } },
              'face-anonymous': { Type: 'Face', Area: { x: 0.7, y: 0.4, w: 0.1, h: 0.2 } },
            },
          },
        },
      },
    };
    const meta = extractMetadata(doc, opts({ faceNames: new Map([['face-known', 'Gaetan']]) }));
    expect(meta.regions).toHaveLength(1);
    expect(meta.regions[0]?.name).toBe('Gaetan');
    expect(meta.regionDimensions).toEqual({ w: 4032, h: 3024 });
    expect(meta.hierarchicalKeywords).toContain('People|Gaetan');
    expect(meta.keywords).toContain('Gaetan');
  });

  it('skips a region whose area is incomplete', () => {
    const doc = {
      xmp: { 'mwg-rs': { Regions: { AppliedToDimensions: { w: 1, h: 1 }, RegionList: { p: { Area: { x: 0.1 } } } } } },
    };
    expect(extractMetadata(doc, opts({ faceNames: new Map([['p', 'X']]) })).regions).toEqual([]);
  });

  it('prefers the reverse-geocoded location over sparse photoshop fields', () => {
    const doc = {
      location: { latitude: 47.6, longitude: -2.79, altitude: 35, city: 'Vannes', country: 'France', isoCountryCode: 'fr', state: 'Morbihan', sublocation: ['Kerlann'] },
      xmp: { photoshop: { City: 'Stale' } },
    };
    const meta = extractMetadata(doc, opts());
    expect(meta.city).toBe('Vannes');
    expect(meta.gps).toEqual({ lat: 47.6, lon: -2.79, alt: 35 });
    expect(meta.location).toBe('Kerlann');
    expect(meta.countryCode).toBe('fr');
  });

  it('falls back to photoshop fields when no location document exists', () => {
    const doc = { xmp: { photoshop: { City: 'Paris', Country: 'France' }, iptcCore: { CountryCode: 'FR' } } };
    const meta = extractMetadata(doc, opts());
    expect(meta.city).toBe('Paris');
    expect(meta.countryCode).toBe('FR');
    expect(meta.gps).toBeNull();
  });

  it('carries the develop block through untouched', () => {
    const crs = '<x:xmpmeta><rdf:RDF>crs</rdf:RDF></x:xmpmeta>';
    expect(extractMetadata({ develop: { xmpCameraRaw: crs } }, opts()).cameraRawXmp).toBe(crs);
  });

  it('reads camera and lens', () => {
    const doc = { xmp: { tiff: { Make: 'Apple', Model: 'iPhone 11 Pro' }, aux: { Lens: '4.25mm f/1.8' } } };
    const meta = extractMetadata(doc, opts());
    expect([meta.make, meta.model, meta.lens]).toEqual(['Apple', 'iPhone 11 Pro', '4.25mm f/1.8']);
  });

  it('returns empty collections for a bare document', () => {
    const meta = extractMetadata({}, opts());
    expect(meta.keywords).toEqual([]);
    expect(meta.regions).toEqual([]);
    expect(meta.gps).toBeNull();
    expect(meta.cameraRawXmp).toBeNull();
  });
});

describe('undated assets', () => {
  it('writes no date when the catalog holds the year-zero placeholder', () => {
    const meta = extractMetadata({ captureDate: '0000-00-00T00:00:00' }, opts());
    expect(meta.captureDate).toBeNull();
  });

  it('keeps a real date', () => {
    const meta = extractMetadata({ captureDate: '2002-02-26T10:00:00+01:00' }, opts());
    expect(meta.captureDate).toBe('2002-02-26T10:00:00+01:00');
  });
});
