import { TileKey, TileBounds, TileData } from '../types';

export class TilePyramid {
  private config: {
    maxLOD: number;
    minLOD: number;
    tileSize: number;
  };

  constructor(config: { maxLOD?: number; minLOD?: number; tileSize?: number } = {}) {
    this.config = {
      maxLOD: config.maxLOD || 16,
      minLOD: config.minLOD || 0,
      tileSize: config.tileSize || 256
    };
  }

  getTileBounds(key: TileKey): TileBounds {
    const n = Math.pow(2, key.lod);
    const tileSize = 360 / n;

    return {
      minLon: -180 + key.x * tileSize,
      maxLon: -180 + (key.x + 1) * tileSize,
      minLat: 90 - (key.y + 1) * tileSize,
      maxLat: 90 - key.y * tileSize,
      minHeight: -500,
      maxHeight: 8848
    };
  }

  tileToLonLat(x: number, y: number, lod: number): { lon: number; lat: number } {
    const n = Math.pow(2, lod);
    const lon = (x / n) * 360 - 180;
    const lat = 90 - (y / n) * 180;
    return { lon, lat };
  }

  lonLatToTile(lon: number, lat: number, lod: number): TileKey {
    const n = Math.pow(2, lod);
    const x = Math.floor(((lon + 180) / 360) * n);
    const y = Math.floor(((90 - lat) / 180) * n);
    return { x, y, lod };
  }

  getParentTile(key: TileKey): TileKey | null {
    if (key.lod <= this.config.minLOD) return null;
    return {
      x: Math.floor(key.x / 2),
      y: Math.floor(key.y / 2),
      lod: key.lod - 1
    };
  }

  getChildTiles(key: TileKey): TileKey[] {
    if (key.lod >= this.config.maxLOD) return [];
    return [
      { x: key.x * 2, y: key.y * 2, lod: key.lod + 1 },
      { x: key.x * 2 + 1, y: key.y * 2, lod: key.lod + 1 },
      { x: key.x * 2, y: key.y * 2 + 1, lod: key.lod + 1 },
      { x: key.x * 2 + 1, y: key.y * 2 + 1, lod: key.lod + 1 }
    ];
  }

  isValidTile(key: TileKey): boolean {
    if (key.lod < this.config.minLOD || key.lod > this.config.maxLOD) return false;
    const n = Math.pow(2, key.lod);
    return key.x >= 0 && key.x < n && key.y >= 0 && key.y < n;
  }

  generateTileMesh(key: TileKey, heightData?: Int16Array): TileData {
    const bounds = this.getTileBounds(key);
    const size = this.config.tileSize;
    const step = (bounds.maxLon - bounds.minLon) / (size - 1);
    const latStep = (bounds.maxLat - bounds.minLat) / (size - 1);

    const vertices = new Float32Array(size * size * 3);
    const normals = new Float32Array(size * size * 3);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 3;
        const lon = bounds.minLon + x * step;
        const lat = bounds.minLat + y * latStep;

        vertices[idx] = lon;
        vertices[idx + 2] = lat;

        if (heightData) {
          const heightIdx = y * size + x;
          vertices[idx + 1] = heightData[heightIdx];
        } else {
          vertices[idx + 1] = this.generateFakeHeight(lon, lat);
        }
      }
    }

    this.calculateNormals(vertices, normals, size);

    const roughness = this.calculateRoughness(vertices, size);

    const indices = new Uint32Array((size - 1) * (size - 1) * 6);
    let idx = 0;

    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const topLeft = y * size + x;
        const topRight = topLeft + 1;
        const bottomLeft = (y + 1) * size + x;
        const bottomRight = bottomLeft + 1;

        indices[idx++] = topLeft;
        indices[idx++] = bottomLeft;
        indices[idx++] = topRight;

        indices[idx++] = topRight;
        indices[idx++] = bottomLeft;
        indices[idx++] = bottomRight;
      }
    }

    return {
      key,
      vertices,
      normals,
      indices,
      bounds,
      roughness
    };
  }

  private calculateRoughness(vertices: Float32Array, size: number): number {
    const heights: number[] = [];
    for (let i = 0; i < size * size; i++) {
      heights.push(vertices[i * 3 + 1]);
    }

    const mean = heights.reduce((a, b) => a + b, 0) / heights.length;
    const variance = heights.reduce((sum, h) => sum + (h - mean) ** 2, 0) / heights.length;
    const stdDev = Math.sqrt(variance);

    return stdDev;
  }

  private generateFakeHeight(lon: number, lat: number): number {
    const noise = Math.sin(lon * 0.1) * Math.cos(lat * 0.1) * 500 +
      Math.sin(lon * 0.05 + 1) * Math.cos(lat * 0.05 + 1) * 300 +
      Math.sin(lon * 0.02) * Math.cos(lat * 0.02) * 800;
    return Math.max(0, noise);
  }

  private calculateNormals(vertices: Float32Array, normals: Float32Array, size: number): void {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 3;

        const hL = x > 0 ? vertices[(y * size + x - 1) * 3 + 1] : vertices[idx + 1];
        const hR = x < size - 1 ? vertices[(y * size + x + 1) * 3 + 1] : vertices[idx + 1];
        const hD = y > 0 ? vertices[((y - 1) * size + x) * 3 + 1] : vertices[idx + 1];
        const hU = y < size - 1 ? vertices[((y + 1) * size + x) * 3 + 1] : vertices[idx + 1];

        const dx = hR - hL;
        const dy = hU - hD;

        const nx = -dx;
        const ny = 2;
        const nz = dy;

        const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
        normals[idx] = nx / len;
        normals[idx + 1] = ny / len;
        normals[idx + 2] = nz / len;
      }
    }
  }

  simplifyTile(tile: TileData, targetLOD: number): TileData {
    const reduction = Math.pow(2, tile.key.lod - targetLOD);
    if (reduction <= 1) return tile;

    const newSize = Math.floor(this.config.tileSize / reduction);
    const bounds = tile.bounds;

    const vertices = new Float32Array(newSize * newSize * 3);
    const normals = new Float32Array(newSize * newSize * 3);

    for (let y = 0; y < newSize; y++) {
      for (let x = 0; x < newSize; x++) {
        const srcIdx = (y * reduction * this.config.tileSize + x * reduction) * 3;
        const dstIdx = (y * newSize + x) * 3;

        vertices[dstIdx] = tile.vertices[srcIdx];
        vertices[dstIdx + 1] = tile.vertices[srcIdx + 1];
        vertices[dstIdx + 2] = tile.vertices[srcIdx + 2];

        normals[dstIdx] = tile.normals[srcIdx];
        normals[dstIdx + 1] = tile.normals[srcIdx + 1];
        normals[dstIdx + 2] = tile.normals[srcIdx + 2];
      }
    }

    const indices = new Uint32Array((newSize - 1) * (newSize - 1) * 6);
    let idx = 0;

    for (let y = 0; y < newSize - 1; y++) {
      for (let x = 0; x < newSize - 1; x++) {
        const topLeft = y * newSize + x;
        const topRight = topLeft + 1;
        const bottomLeft = (y + 1) * newSize + x;
        const bottomRight = bottomLeft + 1;

        indices[idx++] = topLeft;
        indices[idx++] = bottomLeft;
        indices[idx++] = topRight;

        indices[idx++] = topRight;
        indices[idx++] = bottomLeft;
        indices[idx++] = bottomRight;
      }
    }

    return {
      key: { ...tile.key, lod: targetLOD },
      vertices,
      normals,
      indices,
      bounds
    };
  }

  getMaxLOD(): number {
    return this.config.maxLOD;
  }

  getMinLOD(): number {
    return this.config.minLOD;
  }

  getTileSize(): number {
    return this.config.tileSize;
  }
}
