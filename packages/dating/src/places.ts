/**
 * Where the places named in album names are, on the earth.
 *
 * This is world knowledge, written down on purpose. It is not read from the
 * logbook, the catalog or anything else in this project, and it must never be
 * confused with one: the boxes below say where Sainte-Lucie *is*, and the
 * logbook alone says when the boat was there.
 *
 * It exists because matching an album name against the logbook's text is the
 * wrong signal, proved in both directions on real albums. `2000-09 Ste Lucie`
 * matched `ste` in Marina Ste Croix and Juste au Sud; `2002-24 TCI` matched
 * nothing at all, because the book writes Turks, Caicos, Provo and Grand Turk
 * and never the initials. A position does not care what the page calls the
 * place, and the page calls it many things.
 *
 * Boxes are deliberately generous — they must hold the anchorages around an
 * island, not its shoreline — and deliberately disjoint, so that a fix inside
 * one is evidence for one place only.
 */

/** `[south, north, west, east]`, signed decimal degrees. */
export type Box = readonly [number, number, number, number];

export interface Place {
  readonly name: string;
  /**
   * The forms an album name writes it in, normalised: lower case, unaccented,
   * words separated by single spaces. Matched whole-word, so `bvi` finds
   * `BVI2` and `laud` finds `4Laud` without either finding the other.
   */
  readonly terms: readonly string[];
  readonly box: Box;
}

/**
 * Covers 1998-2002, the years the logbook actually spans.
 *
 * An album outside those years never reaches this table — `windowForAlbum`
 * refuses it first, and no box could help it. Adding a place the logbook
 * cannot corroborate would only produce confident-looking silence.
 */
export const PLACES: readonly Place[] = [
  // Portugal and the departure
  { name: 'Lisboa', terms: ['lisboa', 'lisbonne', 'lisbon', 'alges', 'cascais'],
    box: [38.5, 38.85, -9.6, -8.9] },
  { name: 'Portugal', terms: ['portugal', 'algarve', 'porto'], box: [36.9, 41.9, -9.6, -7.4] },
  { name: 'Rio do Minho', terms: ['minho'], box: [41.8, 42.1, -8.95, -8.5] },
  { name: 'Galicia', terms: ['galicia', 'galice', 'bayona', 'vigo'], box: [41.9, 43.9, -9.4, -7.6] },
  { name: 'Alicante', terms: ['alicante'], box: [38.15, 38.5, -0.75, -0.3] },
  { name: 'Nans-les-Pins', terms: ['nans'], box: [43.3, 43.5, 5.7, 5.95] },

  // The Atlantic road
  { name: 'Madere', terms: ['madere', 'madeira', 'funchal', 'mad'], box: [32.5, 33.2, -17.4, -16.1] },
  { name: 'Canaries', terms: ['canaries', 'canarias', 'gran canaria', 'las palmas', 'tenerife'],
    box: [27.5, 29.5, -18.3, -13.3] },
  { name: 'Cap Vert', terms: ['capvert', 'cap vert', 'cabo verde', 'mindelo', 'sao vicente'],
    box: [14.6, 17.4, -25.5, -22.5] },

  // The Antilles, north to south
  { name: 'Turks & Caicos', terms: ['tci', 'turk', 'turks', 'caicos', 'provo', 'providenciales'],
    box: [20.9, 22.3, -73.2, -70.9] },
  { name: 'Saint-Martin', terms: ['saint martin', 'st martin', 'sint maarten', 'marigot'],
    box: [18.0, 18.15, -63.2, -62.95] },
  { name: 'Saint-Barthelemy', terms: ['saint bart', 'st bart', 'st barth', 'saint barthelemy'],
    box: [17.85, 18.0, -62.95, -62.75] },
  { name: 'British Virgin Islands', terms: ['bvi', 'tortola', 'virgin gorda'],
    box: [18.2, 18.9, -64.9, -64.1] },
  { name: 'Vierges Americaines', terms: ['vierges americaines', 'usvi', 'saint thomas',
    'st thomas', 'sainte croix', 'st croix'], box: [17.6, 18.45, -65.15, -64.55] },
  { name: 'Guadeloupe', terms: ['guadeloupe', 'marie galante', 'les saintes', 'deshaies'],
    box: [15.7, 16.6, -62.0, -60.9] },
  { name: 'Martinique', terms: ['martinique', 'fort de france', 'le marin'],
    box: [14.3, 14.95, -61.3, -60.75] },
  { name: 'Sainte-Lucie', terms: ['ste lucie', 'sainte lucie', 'saint lucia', 'rodney bay'],
    box: [13.65, 14.15, -61.15, -60.85] },
  { name: 'Saint-Vincent', terms: ['saint vincent', 'st vincent'], box: [13.05, 13.45, -61.35, -61.05] },
  { name: 'Grenadines', terms: ['grenadines', 'union', 'bequia', 'mayreau', 'carriacou',
    'tobago cays', 'clifton'], box: [12.4, 13.1, -61.6, -61.1] },
  { name: 'Trinidad', terms: ['trinidad', 'chaguaramas'], box: [10.0, 10.9, -62.0, -60.8] },

  // Venezuela
  { name: 'Los Testigos', terms: ['testigos'], box: [11.2, 11.6, -63.2, -62.9] },
  { name: 'Venezuela', terms: ['venezuela', 'margarita', 'cumana', 'mochima', 'coche',
    'cubagua', 'puerto la cruz'], box: [9.8, 11.2, -66.6, -61.4] },
  { name: 'Merida', terms: ['merida'], box: [8.3, 9.05, -71.5, -70.75] },

  // The Bahamas and Florida
  { name: 'Exumas', terms: ['exumas', 'exuma', 'georgetown'], box: [23.2, 24.9, -77.0, -75.5] },
  { name: 'Abacos', terms: ['abacos', 'abaco', 'marsh harbour'], box: [26.1, 27.3, -77.6, -76.6] },
  { name: 'Bahamas', terms: ['bahamas', 'nassau', 'bimini', 'eleuthera'],
    box: [22.4, 26.0, -79.4, -72.6] },
  { name: 'Fort Lauderdale', terms: ['lauderdale', 'laud'], box: [25.9, 26.4, -80.3, -79.9] },
  { name: 'Miami', terms: ['miami'], box: [25.6, 25.9, -80.35, -80.1] },

  // Reachable by aeroplane, never by Funiculi Funicula. Named so that "the
  // logbook has no fix there" can be the answer, instead of "the album names
  // nowhere" — which would be false, and would send a reader looking for a
  // place word that is already right there in the name.
  { name: 'Maldives', terms: ['maldives'], box: [3.0, 7.2, 72.6, 73.8] },
  { name: 'France', terms: ['france'], box: [42.3, 51.1, -4.8, 8.2] },
];

/** Lower case, unaccented, every run of non-letters collapsed to one space. */
function normalise(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/gu, '').toLowerCase()
    .replace(/[^a-z]+/gu, ' ').trim();
}

/**
 * The places an album's name points at, in the order it writes them.
 *
 * The order is the payload for a passage: `2002-05-BVI - Turk and Caicos` is a
 * crossing from the first to the second, and a window that runs from the last
 * fix in one box to the first fix in the other is far tighter than either box
 * on its own.
 *
 * The numeric prefix disappears on its own — digits are not letters — which is
 * the right outcome for a reason argued at length elsewhere: `2000-09` in front
 * of an album that the positions place in July is neither a month nor a rank.
 */
export function placesForAlbum(albumPath: string): Place[] {
  const hay = ` ${normalise(albumPath.split('/').pop() ?? '')} `;
  const hits: { place: Place; at: number }[] = [];
  for (const place of PLACES) {
    let at = -1;
    for (const term of place.terms) {
      const i = hay.indexOf(` ${term} `);
      if (i !== -1 && (at === -1 || i < at)) at = i;
    }
    if (at !== -1) hits.push({ place, at });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.place);
}
