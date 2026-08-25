import type { AssetMetadata } from './metadata.ts';

const NS = {
  x: 'adobe:ns:meta/',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  dc: 'http://purl.org/dc/elements/1.1/',
  xmp: 'http://ns.adobe.com/xap/1.0/',
  lr: 'http://ns.adobe.com/lightroom/1.0/',
  exif: 'http://ns.adobe.com/exif/1.0/',
  aux: 'http://ns.adobe.com/exif/1.0/aux/',
  tiff: 'http://ns.adobe.com/tiff/1.0/',
  photoshop: 'http://ns.adobe.com/photoshop/1.0/',
  Iptc4xmpCore: 'http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/',
  'mwg-rs': 'http://www.metadataworkinggroup.com/schemas/regions/',
  stDim: 'http://ns.adobe.com/xap/1.0/sType/Dimensions#',
  stArea: 'http://ns.adobe.com/xmp/sType/Area#',
} as const;

const esc = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * XMP stores coordinates as `deg,min.decimalHemisphere` — not as a decimal degree.
 * Writing a plain decimal here puts the pin in the wrong place.
 */
export function toXmpCoordinate(value: number, positive: string, negative: string): string {
  const hemisphere = value >= 0 ? positive : negative;
  const abs = Math.abs(value);
  const degrees = Math.floor(abs);
  const minutes = (abs - degrees) * 60;
  return `${degrees},${minutes.toFixed(5)}${hemisphere}`;
}

const bag = (prefix: string, tag: string, values: readonly string[]): string[] =>
  values.length === 0
    ? []
    : [
        `   <${prefix}:${tag}>`,
        '    <rdf:Bag>',
        ...values.map((v) => `     <rdf:li>${esc(v)}</rdf:li>`),
        '    </rdf:Bag>',
        `   </${prefix}:${tag}>`,
      ];

const alt = (prefix: string, tag: string, value: string | null): string[] =>
  value === null
    ? []
    : [
        `   <${prefix}:${tag}>`,
        '    <rdf:Alt>',
        `     <rdf:li xml:lang="x-default">${esc(value)}</rdf:li>`,
        '    </rdf:Alt>',
        `   </${prefix}:${tag}>`,
      ];

const seq = (prefix: string, tag: string, values: readonly string[]): string[] =>
  values.length === 0
    ? []
    : [
        `   <${prefix}:${tag}>`,
        '    <rdf:Seq>',
        ...values.map((v) => `     <rdf:li>${esc(v)}</rdf:li>`),
        '    </rdf:Seq>',
        `   </${prefix}:${tag}>`,
      ];

function regionBlock(meta: AssetMetadata): string[] {
  if (meta.regions.length === 0 || meta.regionDimensions === null) return [];
  const { w, h } = meta.regionDimensions;
  return [
    '   <mwg-rs:Regions rdf:parseType="Resource">',
    '    <mwg-rs:AppliedToDimensions rdf:parseType="Resource">',
    `     <stDim:w>${w}</stDim:w>`,
    `     <stDim:h>${h}</stDim:h>`,
    '     <stDim:unit>pixel</stDim:unit>',
    '    </mwg-rs:AppliedToDimensions>',
    '    <mwg-rs:RegionList>',
    '     <rdf:Bag>',
    ...meta.regions.flatMap((r) => [
      '      <rdf:li rdf:parseType="Resource">',
      `       <mwg-rs:Name>${esc(r.name)}</mwg-rs:Name>`,
      '       <mwg-rs:Type>Face</mwg-rs:Type>',
      '       <mwg-rs:Area rdf:parseType="Resource">',
      // Lightroom's area is the face box corner plus size; MWG wants the centre.
      `        <stArea:x>${(r.x + r.w / 2).toFixed(6)}</stArea:x>`,
      `        <stArea:y>${(r.y + r.h / 2).toFixed(6)}</stArea:y>`,
      `        <stArea:w>${r.w.toFixed(6)}</stArea:w>`,
      `        <stArea:h>${r.h.toFixed(6)}</stArea:h>`,
      '        <stArea:unit>normalized</stArea:unit>',
      '       </mwg-rs:Area>',
      '      </rdf:li>',
    ]),
    '     </rdf:Bag>',
    '    </mwg-rs:RegionList>',
    '   </mwg-rs:Regions>',
  ];
}

function simple(prefix: string, tag: string, value: string | number | null): string[] {
  return value === null ? [] : [`   <${prefix}:${tag}>${esc(String(value))}</${prefix}:${tag}>`];
}

/** The `rdf:Description` carrying everything this project derives from the catalog. */
function describedMetadata(meta: AssetMetadata): string[] {
  const used = [
    'dc', 'xmp', 'lr', 'exif', 'aux', 'tiff', 'photoshop', 'Iptc4xmpCore', 'mwg-rs', 'stDim', 'stArea',
  ] as const;

  return [
    '  <rdf:Description rdf:about=""',
    ...used.map((p) => `    xmlns:${p}="${NS[p]}"`),
    '   >',
    ...simple('xmp', 'Rating', meta.rating),
    ...simple('xmp', 'CreateDate', meta.captureDate),
    ...simple('exif', 'DateTimeOriginal', meta.captureDate),
    ...bag('dc', 'subject', meta.keywords),
    ...bag('lr', 'hierarchicalSubject', meta.hierarchicalKeywords),
    ...alt('dc', 'title', meta.title),
    ...alt('dc', 'description', meta.description),
    ...alt('dc', 'rights', meta.rights),
    ...seq('dc', 'creator', meta.creator),
    ...(meta.gps
      ? [
          `   <exif:GPSLatitude>${toXmpCoordinate(meta.gps.lat, 'N', 'S')}</exif:GPSLatitude>`,
          `   <exif:GPSLongitude>${toXmpCoordinate(meta.gps.lon, 'E', 'W')}</exif:GPSLongitude>`,
          ...(meta.gps.alt === null
            ? []
            : [
                `   <exif:GPSAltitude>${Math.round(Math.abs(meta.gps.alt) * 100)}/100</exif:GPSAltitude>`,
                `   <exif:GPSAltitudeRef>${meta.gps.alt < 0 ? 1 : 0}</exif:GPSAltitudeRef>`,
              ]),
        ]
      : []),
    ...simple('photoshop', 'City', meta.city),
    ...simple('photoshop', 'State', meta.state),
    ...simple('photoshop', 'Country', meta.country),
    ...simple('Iptc4xmpCore', 'CountryCode', meta.countryCode),
    ...simple('Iptc4xmpCore', 'Location', meta.location),
    ...simple('tiff', 'Make', meta.make),
    ...simple('tiff', 'Model', meta.model),
    ...simple('aux', 'Lens', meta.lens),
    ...regionBlock(meta),
    '  </rdf:Description>',
  ];
}

const EMPTY_PACKET = [
  '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="adobe_mcp phase 1">',
  ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
  ' </rdf:RDF>',
  '</x:xmpmeta>',
].join('\n');

/**
 * Builds the XMP packet for one asset.
 *
 * Lightroom's own `crs:` document is reused **verbatim** rather than re-serialized:
 * it is the edit, and any field this project fails to understand would otherwise be
 * silently dropped. Derived metadata is appended as a second `rdf:Description`,
 * which RDF allows and Lightroom merges on read.
 */
export function buildXmp(meta: AssetMetadata): string {
  const base = meta.cameraRawXmp ?? EMPTY_PACKET;
  const close = base.lastIndexOf('</rdf:RDF>');
  if (close === -1) {
    // Not a shape we recognise; fall back to a packet holding only our own fields
    // rather than risking a malformed file.
    return insertInto(EMPTY_PACKET, describedMetadata(meta));
  }
  return insertInto(base, describedMetadata(meta));
}

function insertInto(packet: string, lines: readonly string[]): string {
  const close = packet.lastIndexOf('</rdf:RDF>');
  return `${packet.slice(0, close)}${lines.join('\n')}\n${packet.slice(close)}`;
}

/** Sidecars must carry the packet wrapper Lightroom looks for. */
export function toSidecar(xmp: string): string {
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n${xmp}\n<?xpacket end="w"?>\n`;
}
