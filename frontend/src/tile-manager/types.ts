import { TileKey, TileData } from '../terrain-engine';

export interface TileCacheEntry {
  data: TileData;
  timestamp: number;
  accessCount: number;
  lastAccessOrder?: number;
}

export interface TileRequest {
  key: TileKey;
  priority: number;
  resolve: (data: TileData) => void;
  reject: (error: Error) => void;
}

export interface PushedTile {
  key: TileKey;
  data: ArrayBuffer;
  received: number;
}

export interface TileManagerConfig {
  baseUrl: string;
  maxCacheSize: number;
  maxConcurrentRequests: number;
  cacheTTL: number;
}
