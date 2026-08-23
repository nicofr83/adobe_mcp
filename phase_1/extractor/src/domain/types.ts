/** Documents decoded out of the Lightroom cloud catalog, narrowed to what the plan needs. */

export type AlbumSubtype = 'collection' | 'collection_set' | 'topic' | 'cluster';

export interface AlbumDoc {
  readonly id: string;
  readonly subtype: AlbumSubtype;
  readonly name: string;
  readonly parentId: string | null;
  /** Lightroom-generated album hidden from the Organize view. */
  readonly hideInOrganize: boolean;
  /** Lightroom-generated "story" album. */
  readonly isStory: boolean;
}

/** What a photo actually carries, so a sample can be chosen to exercise it. */
export interface Coverage {
  readonly hasRating: boolean;
  readonly hasFlag: boolean;
  readonly hasGps: boolean;
  readonly hasPlaceNames: boolean;
  readonly hasFaces: boolean;
  /** At least one face region resolves to a named person. */
  readonly hasNamedFaces: boolean;
  readonly hasKeywords: boolean;
  readonly hasAutoTags: boolean;
  readonly hasDevelop: boolean;
}

export const EMPTY_COVERAGE: Coverage = {
  hasRating: false, hasFlag: false, hasGps: false, hasPlaceNames: false,
  hasFaces: false, hasNamedFaces: false, hasKeywords: false, hasAutoTags: false, hasDevelop: false,
};

export interface AssetDoc extends Coverage {
  readonly id: string;
  readonly subtype: 'image' | 'video';
  readonly captureDate: string | null;
  readonly fileName: string | null;
  readonly fileSize: number | null;
  readonly sha256: string | null;
  readonly contentType: string | null;
}

export interface PersonDoc {
  readonly id: string;
  readonly name: string | null;
}

export interface Membership {
  readonly albumId: string;
  readonly assetId: string;
}

/** Which clause of the primary-album rule decided this asset's folder. */
export type PrimaryRule =
  | 'only-album'
  | 'nested-over-root'
  | 'smallest-album'
  | 'name-order'
  | 'unfiled';

export interface PlannedAsset extends Coverage {
  readonly assetId: string;
  readonly subtype: 'image' | 'video';
  readonly captureDate: string | null;
  readonly sourcePath: string | null;
  readonly targetPath: string;
  readonly primaryAlbumId: string | null;
  readonly primaryAlbumPath: string | null;
  readonly rule: PrimaryRule;
  readonly albumIds: readonly string[];
  readonly fileSize: number | null;
  readonly sha256: string | null;
  /** True when the original is not present in the local cache. */
  readonly missingSource: boolean;
  /** True when the file name had to change to avoid a clash inside its folder. */
  readonly renamed: boolean;
}
