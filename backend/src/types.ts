export interface TileKey {
  x: number;
  y: number;
  lod: number;
}

export interface TileBounds {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  minHeight: number;
  maxHeight: number;
}

export interface TileData {
  key: TileKey;
  vertices: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  bounds: TileBounds;
  roughness: number;
}

export interface CompressedTile {
  key: TileKey;
  data: Buffer;
  format: 'draco' | 'custom';
  bounds: TileBounds;
  vertexCount: number;
  indexCount: number;
}

export interface ProfilePoint {
  lon: number;
  lat: number;
  elevation: number;
  distance: number;
  index: number;
  slope?: number;
  slopeAngle?: number;
}

export interface ProfileRequest {
  points: Array<{ lon: number; lat: number }>;
  resolution?: number;
  sampleDistance?: number;
}

export interface ProfileResult {
  points: ProfilePoint[];
  minElevation: number;
  maxElevation: number;
  totalDistance: number;
}

export interface HGTHeader {
  version: number;
  width: number;
  height: number;
  compression: 'none' | 'rle';
  minHeight: number;
  maxHeight: number;
}

export interface HGTData {
  header: HGTHeader;
  heights: Int16Array;
}

export interface TilePyramidConfig {
  maxLOD: number;
  minLOD: number;
  tileSize: number;
  dataDir: string;
}
