import { describe, expect, it } from 'vitest';
import { buildXmp, toSidecar, toXmpCoordinate } from './xmp.ts';
import type { AssetMetadata } from './metadata.ts';

const meta = (over: Partial<AssetMetadata> = {}): AssetMetadata => ({
  rating: null, flag: null, keywords: [], hierarchicalKeywords: [], title: null,
  description: null, creator: [], rights: null, gps: null, city: null, state: null,
  country: null, countryCode: null, location: null, captureDate: null, make: null,
  model: null, lens: null, regions: [], regionDimensions: null, cameraRawXmp: null, ...over,
});

describe('toXmpCoordinate', () => {
  it('writes degrees, decimal minutes and a hemisphere', () => {
    expect(toXmpCoordinate(47.668092, 'N', 'S')).toBe('47,40.08552N');
  });

  it('uses the negative hemisphere below zero, without a minus sign', () => {
    expect(toXmpCoordinate(-2.793056, 'E', 'W')).toBe('2,47.58336W');
  });

  it('handles a whole degree', () => {
    expect(toXmpCoordinate(45, 'N', 'S')).toBe('45,0.00000N');
  });
});

describe('buildXmp', () => {
  it('produces a well-formed packet from nothing', () => {
    const xmp = buildXmp(meta());
    expect(xmp).toContain('<x:xmpmeta');
    expect(xmp).toContain('</rdf:RDF>');
    expect(xmp.indexOf('<rdf:Description')).toBeLessThan(xmp.indexOf('</rdf:RDF>'));
  });

  it('keeps the develop block verbatim and appends its own description', () => {
    const crs = [
      '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
      ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
      '  <rdf:Description crs:Exposure2012="+1.50"/>',
      ' </rdf:RDF>',
      '</x:xmpmeta>',
    ].join('\n');
    const xmp = buildXmp(meta({ cameraRawXmp: crs, rating: 4 }));
    expect(xmp).toContain('crs:Exposure2012="+1.50"');
    expect(xmp).toContain('<xmp:Rating>4</xmp:Rating>');
    expect(xmp.indexOf('crs:Exposure2012')).toBeLessThan(xmp.indexOf('<xmp:Rating>'));
  });

  it('falls back to its own packet when the develop block is unrecognisable', () => {
    const xmp = buildXmp(meta({ cameraRawXmp: 'not xmp at all', rating: 2 }));
    expect(xmp).toContain('<x:xmpmeta');
    expect(xmp).toContain('<xmp:Rating>2</xmp:Rating>');
    expect(xmp).not.toContain('not xmp at all');
  });

  it('writes flat and hierarchical keywords', () => {
    const xmp = buildXmp(meta({ keywords: ['plage'], hierarchicalKeywords: ['Albums|2015|zoo'] }));
    expect(xmp).toContain('<dc:subject>');
    expect(xmp).toContain('<rdf:li>plage</rdf:li>');
    expect(xmp).toContain('<rdf:li>Albums|2015|zoo</rdf:li>');
  });

  it('omits empty containers rather than writing empty bags', () => {
    const xmp = buildXmp(meta());
    expect(xmp).not.toContain('<dc:subject>');
    expect(xmp).not.toContain('<lr:hierarchicalSubject>');
    expect(xmp).not.toContain('<mwg-rs:Regions');
  });

  it('escapes characters that would break the XML', () => {
    const xmp = buildXmp(meta({ keywords: ['a & b <c>'], title: 'He said "hi"' }));
    expect(xmp).toContain('a &amp; b &lt;c&gt;');
    expect(xmp).toContain('He said &quot;hi&quot;');
    expect(xmp).not.toContain('<c>');
  });

  it('writes GPS in the XMP coordinate format', () => {
    const xmp = buildXmp(meta({ gps: { lat: 47.668092, lon: -2.793056, alt: 35 } }));
    expect(xmp).toContain('<exif:GPSLatitude>47,40.08552N</exif:GPSLatitude>');
    expect(xmp).toContain('<exif:GPSLongitude>2,47.58336W</exif:GPSLongitude>');
    expect(xmp).toContain('<exif:GPSAltitude>3500/100</exif:GPSAltitude>');
    expect(xmp).toContain('<exif:GPSAltitudeRef>0</exif:GPSAltitudeRef>');
  });

  it('marks an altitude below sea level', () => {
    const xmp = buildXmp(meta({ gps: { lat: 1, lon: 1, alt: -5 } }));
    expect(xmp).toContain('<exif:GPSAltitudeRef>1</exif:GPSAltitudeRef>');
  });

  it('converts a face box corner into the centre point MWG expects', () => {
    const xmp = buildXmp(
      meta({
        regions: [{ name: 'Gaetan', x: 0.3, y: 0.4, w: 0.1, h: 0.2 }],
        regionDimensions: { w: 4032, h: 3024 },
      }),
    );
    expect(xmp).toContain('<mwg-rs:Name>Gaetan</mwg-rs:Name>');
    expect(xmp).toContain('<stArea:x>0.350000</stArea:x>');
    expect(xmp).toContain('<stArea:y>0.500000</stArea:y>');
    expect(xmp).toContain('<stDim:w>4032</stDim:w>');
  });

  it('skips regions when the source gave no image dimensions', () => {
    const xmp = buildXmp(meta({ regions: [{ name: 'X', x: 0, y: 0, w: 1, h: 1 }] }));
    expect(xmp).not.toContain('<mwg-rs:Regions');
  });
});

describe('toSidecar', () => {
  it('wraps the packet in the markers Lightroom looks for', () => {
    const out = toSidecar('<x:xmpmeta/>');
    expect(out.startsWith('<?xpacket begin=')).toBe(true);
    expect(out.trimEnd().endsWith('<?xpacket end="w"?>')).toBe(true);
  });
});
