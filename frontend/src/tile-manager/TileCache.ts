import { TileKey, TileData } from '../terrain-engine';
import { TileCacheEntry } from './types';

function hilbertXYToIndex(n: number, x: number, y: number): number {
  let rx: number, ry: number, s: number;
  let d = 0;
  x = Math.max(0, Math.min(n - 1, x));
  y = Math.max(0, Math.min(n - 1, y));

  for (s = n >> 1; s > 0; s >>= 1) {
    rx = (x & s) > 0 ? 1 : 0;
    ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);

    if (ry === 0) {
      if (rx === 1) {
        x = n - 1 - x;
        y = n - 1 - y;
      }
      [x, y] = [y, x];
    }
  }
  return d;
}

function hilbertIndexToXY(n: number, d: number): [number, number] {
  let rx: number, ry: number, s: number;
  let x = 0, y = 0;

  for (s = 1, t = d; s < n; s *= 2) {
    rx = 1 & (t >> 1);
    ry = 1 & (t ^ rx);

    if (ry === 0) {
      if (rx === 1) {
        x = s - 1 - x;
        y = s - 1 - y;
      }
      [x, y] = [y, x];
    }

    x += s * rx;
    y += s * ry;
    t >>= 2;
  }
  return [x, y];
}

export class TileCache {
  private cache: Map<number, TileCacheEntry> = new Map();
  private hilbertIndexMap: Map<string, number> = new Map();
  private sortedIndices: number[] = [];
  private maxSize: number;
  private ttl: number;
  private maxHilbertOrder: number = 16;
  private spatialLocalityWeight: number = 0.3;

  constructor(maxSize: number = 1000, ttl: number = 300000) {
    this.maxSize = maxSize;
    this.ttl = ttl;
  }

  private getHilbertIndex(key: TileKey): number {
    const keyStr = `${key.lod}_${key.x}_${key.y}`;
    const cached = this.hilbertIndexMap.get(keyStr);
    if (cached !== undefined) return cached;

    const n = Math.pow(2, Math.min(key.lod, this.maxHilbertOrder));
    const x = Math.max(0, Math.min(n - 1, key.x));
    const y = Math.max(0, Math.min(n - 1, key.y));
    const index = hilbertXYToIndex(n, x, y);
    const compositeIndex = (key.lod << 24) | (index & 0x00FFFFFF);

    this.hilbertIndexMap.set(keyStr, compositeIndex);
    return compositeIndex;
  }

  private keyToString(key: TileKey): string {
    return `${key.lod}_${key.x}_${key.y}`;
  }

  get(key: TileKey): TileData | null {
    const hilbertIndex = this.getHilbertIndex(key);
    const entry = this.cache.get(hilbertIndex);

    if (!entry) return null;

    if (Date.now() - entry.timestamp > this.ttl) {
      this.cache.delete(hilbertIndex);
      this.hilbertIndexMap.delete(this.keyToString(key));
      this.updateSortedIndices();
      return null;
    }

    entry.accessCount++;
    entry.timestamp = Date.now();
    entry.lastAccessOrder = this.cache.size;

    return entry.data;
  }

  put(key: TileKey, data: TileData): void {
    const hilbertIndex = this.getHilbertIndex(key);

    if (this.cache.has(hilbertIndex)) {
      const entry = this.cache.get(hilbertIndex)!;
      entry.data = data;
      entry.timestamp = Date.now();
      entry.accessCount++;
      return;
    }

    if (this.cache.size >= this.maxSize) {
      this.evictSpatially();
    }

    this.cache.set(hilbertIndex, {
      data,
      timestamp: Date.now(),
      accessCount: 1,
      lastAccessOrder: this.cache.size
    });

    this.updateSortedIndices();
  }

  private updateSortedIndices(): void {
    this.sortedIndices = Array.from(this.cache.keys()).sort((a, b) => a - b);
  }

  private evictSpatially(): void {
    if (this.cache.size === 0) return;

    const now = Date.now();
    let worstScore = -Infinity;
    let worstIndex: number | null = null;
    let worstHilbert: number | null = null;

    const centerHilbert = this.findCenterHilbertIndex();

    for (const [hilbertIndex, entry] of this.cache.entries()) {
      const age = (now - entry.timestamp) / this.ttl;
      const accessScore = 1 / (1 + entry.accessCount);

      let spatialDistance = 0;
      if (centerHilbert !== null) {
        const lodDiff = Math.abs((hilbertIndex >> 24) - (centerHilbert >> 24));
        const indexDiff = Math.abs((hilbertIndex & 0x00FFFFFF) - (centerHilbert & 0x00FFFFFF));
        spatialDistance = lodDiff * 1000 + Math.log2(1 + indexDiff);
        spatialDistance = Math.min(1, spatialDistance / 10000);
      }

      const score =
        age * (1 - this.spatialLocalityWeight) +
        accessScore * 0.2 +
        spatialDistance * this.spatialLocalityWeight;

      if (score > worstScore) {
        worstScore = score;
        worstIndex = hilbertIndex;
        worstHilbert = hilbertIndex;
      }
    }

    if (worstIndex !== null) {
      this.cache.delete(worstIndex);
      if (worstHilbert !== null) {
        for (const [keyStr, idx] of this.hilbertIndexMap.entries()) {
          if (idx === worstHilbert) {
            this.hilbertIndexMap.delete(keyStr);
            break;
          }
        }
      }
      this.updateSortedIndices();
    }
  }

  private findCenterHilbertIndex(): number | null {
    const indices = Array.from(this.cache.keys());
    if (indices.length === 0) return null;

    indices.sort((a, b) => a - b);
    return indices[Math.floor(indices.length / 2)];
  }

  getSpatialNeighbors(key: TileKey, count: number = 4): TileKey[] {
    const hilbertIndex = this.getHilbertIndex(key);
    const pos = this.sortedIndices.indexOf(hilbertIndex);
    if (pos === -1) return [];

    const neighbors: TileKey[] = [];
    const start = Math.max(0, pos - count);
    const end = Math.min(this.sortedIndices.length, pos + count + 1);

    for (let i = start; i < end; i++) {
      if (i === pos) continue;
      const idx = this.sortedIndices[i];
      const tileKey = this.hilbertIndexToTileKey(idx);
      if (tileKey) neighbors.push(tileKey);
    }

    return neighbors.slice(0, count);
  }

  private hilbertIndexToTileKey(hilbertIndex: number): TileKey | null {
    for (const [keyStr, idx] of this.hilbertIndexMap.entries()) {
      if (idx === hilbertIndex) {
        const [lodStr, xStr, yStr] = keyStr.split('_');
        return {
          lod: parseInt(lodStr),
          x: parseInt(xStr),
          y: parseInt(yStr)
        };
      }
    }
    return null;
  }

  has(key: TileKey): boolean {
    const hilbertIndex = this.getHilbertIndex(key);
    const entry = this.cache.get(hilbertIndex);

    if (!entry) return false;

    if (Date.now() - entry.timestamp > this.ttl) {
      this.cache.delete(hilbertIndex);
      this.hilbertIndexMap.delete(this.keyToString(key));
      this.updateSortedIndices();
      return false;
    }

    return true;
  }

  delete(key: TileKey): boolean {
    const hilbertIndex = this.getHilbertIndex(key);
    const deleted = this.cache.delete(hilbertIndex);
    if (deleted) {
      this.hilbertIndexMap.delete(this.keyToString(key));
      this.updateSortedIndices();
    }
    return deleted;
  }

  clear(): void {
    this.cache.clear();
    this.hilbertIndexMap.clear();
    this.sortedIndices = [];
  }

  get size(): number {
    return this.cache.size;
  }

  cleanupExpired(): void {
    const now = Date.now();
    const expired: number[] = [];

    for (const [hilbertIndex, entry] of this.cache.entries()) {
      if (now - entry.timestamp > this.ttl) {
        expired.push(hilbertIndex);
      }
    }

    for (const idx of expired) {
      this.cache.delete(idx);
      for (const [keyStr, mapIdx] of this.hilbertIndexMap.entries()) {
        if (mapIdx === idx) {
          this.hilbertIndexMap.delete(keyStr);
          break;
        }
      }
    }

    if (expired.length > 0) {
      this.updateSortedIndices();
    }
  }

  getAllKeys(): TileKey[] {
    const keys: TileKey[] = [];
    for (const [keyStr] of this.hilbertIndexMap.entries()) {
      const [lodStr, xStr, yStr] = keyStr.split('_');
      keys.push({
        lod: parseInt(lodStr),
        x: parseInt(xStr),
        y: parseInt(yStr)
      });
    }
    return keys;
  }

  getSortedKeys(): TileKey[] {
    const keys: TileKey[] = [];
    for (const hilbertIndex of this.sortedIndices) {
      const tileKey = this.hilbertIndexToTileKey(hilbertIndex);
      if (tileKey) keys.push(tileKey);
    }
    return keys;
  }
}
