export interface PersonDoc {
  readonly id: string;
  readonly name: string | null;
}

/** One line of Phase 1's `manifests/export.jsonl` — the bridge between the two catalogs. */
export interface ManifestEntry {
  readonly assetId: string;
  readonly subtype: 'image' | 'video';
  readonly captureDate: string | null;
  readonly targetPath: string;
  readonly primaryAlbumPath: string | null;
  readonly albumIds: readonly string[];
  readonly fileSize: number | null;
  readonly sha256: string | null;
  readonly missingSource: boolean;
}

export interface FaceBox {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PhotoRecord {
  readonly cloudAssetId: string;
  readonly path: string;
  readonly folder: string;
  readonly albumPath: string | null;
  readonly groupName: string | null;
  readonly year: number | null;
  readonly month: number | null;
  readonly day: number | null;
  readonly sequence: number | null;
  readonly dateSource: string;
  readonly captureDate: string | null;
  readonly rating: number | null;
  readonly flag: string | null;
  readonly format: string;
  readonly fileSize: number | null;
  readonly sha256: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly aestheticsScore: number | null;
  readonly cameraMake: string | null;
  readonly cameraModel: string | null;
  readonly lens: string | null;
  readonly iso: number | null;
  readonly aperture: number | null;
  readonly shutter: string | null;
  readonly focalLength: number | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly altitude: number | null;
  readonly city: string | null;
  readonly state: string | null;
  readonly country: string | null;
  readonly countryCode: string | null;
  readonly sublocation: string | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly hasDevelop: boolean;
  readonly faces: readonly FaceBox[];
  readonly userKeywords: readonly string[];
  readonly aiTags: readonly { readonly name: string; readonly confidence: number }[];
  readonly albumPaths: readonly string[];
}
