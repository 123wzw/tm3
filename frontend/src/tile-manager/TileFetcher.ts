import { TileKey, TileData, TileBounds } from '../terrain-engine';
import { TileManagerConfig, PushedTile } from './types';

export class TileFetcher {
  private config: TileManagerConfig;
  private pendingRequests: Map<string, Promise<TileData>> = new Map();
  private pushedTiles: Map<string, PushedTile> = new Map();
  private pushStream: ReadableStream | null = null;

  constructor(config: TileManagerConfig) {
    this.config = config;
  }

  private keyToString(key: TileKey): string {
    return `${key.lod}_${key.x}_${key.y}`;
  }

  async fetchTile(key: TileKey): Promise<TileData> {
    const keyStr = this.keyToString(key);

    if (this.pendingRequests.has(keyStr)) {
      return this.pendingRequests.get(keyStr)!;
    }

    const pushed = this.pushedTiles.get(keyStr);
    if (pushed) {
      this.pushedTiles.delete(keyStr);
      return this.decodeTileData(pushed.data, key);
    }

    const promise = this.doFetchTile(key);
    this.pendingRequests.set(keyStr, promise);

    try {
      const result = await promise;
      return result;
    } finally {
      this.pendingRequests.delete(keyStr);
    }
  }

  private async doFetchTile(key: TileKey): Promise<TileData> {
    const url = `${this.config.baseUrl}/tiles/${key.lod}/${key.x}/${key.y}`;
    
    const response = await fetch(url, {
      headers: {
        'Accept': 'application/octet-stream',
        'X-Enable-Push': 'true'
      },
      credentials: 'same-origin'
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch tile: ${response.status}`);
    }

    const buffer = await response.arrayBuffer();
    return this.decodeTileData(buffer, key);
  }

  private decodeTileData(buffer: ArrayBuffer, key: TileKey): TileData {
    const view = new DataView(buffer);
    let offset = 0;

    const magic = view.getUint32(offset, true);
    offset += 4;

    if (magic !== 0x454C4954) {
      throw new Error('Invalid tile magic number');
    }

    const version = view.getUint8(offset);
    offset += 1;

    const vertexCount = view.getUint32(offset, true);
    offset += 4;

    const indexCount = view.getUint32(offset, true);
    offset += 4;

    const bounds: TileBounds = {
      minLon: view.getFloat64(offset, true),
      maxLon: view.getFloat64(offset + 8, true),
      minLat: view.getFloat64(offset + 16, true),
      maxLat: view.getFloat64(offset + 24, true),
      minHeight: view.getFloat32(offset + 32, true),
      maxHeight: view.getFloat32(offset + 36, true)
    };
    offset += 40;

    let roughness = 1.0;
    if (version >= 2) {
      roughness = view.getFloat32(offset, true);
      offset += 4;
    }

    const vertices = new Float32Array(buffer, offset, vertexCount * 3);
    offset += vertexCount * 3 * 4;

    const normals = new Float32Array(buffer, offset, vertexCount * 3);
    offset += vertexCount * 3 * 4;

    const indices = new Uint32Array(buffer, offset, indexCount);
    offset += indexCount * 4;

    return {
      key,
      vertices: new Float32Array(vertices),
      normals: new Float32Array(normals),
      indices: new Uint32Array(indices),
      bounds,
      roughness
    };
  }

  async setupPushStream(): Promise<void> {
    try {
      const response = await fetch(`${this.config.baseUrl}/tiles/stream`, {
        headers: {
          'Accept': 'text/event-stream',
          'X-Stream-Mode': 'push'
        }
      });

      if (!response.body) return;

      this.pushStream = response.body;
      this.processPushStream();
    } catch (e) {
      console.warn('Push stream not available:', e);
    }
  }

  private async processPushStream(): Promise<void> {
    if (!this.pushStream) return;

    const reader = this.pushStream.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data:')) {
            try {
              const data = JSON.parse(line.slice(5));
              if (data.type === 'tile-push' && data.key && data.url) {
                this.fetchPushedTile(data.key, data.url);
              }
            } catch {}
          }
        }
      }
    } catch (e) {
      console.warn('Push stream error:', e);
    }
  }

  private async fetchPushedTile(key: TileKey, url: string): Promise<void> {
    try {
      const response = await fetch(url);
      if (response.ok) {
        const buffer = await response.arrayBuffer();
        const keyStr = this.keyToString(key);
        this.pushedTiles.set(keyStr, {
          key,
          data: buffer,
          received: Date.now()
        });

        setTimeout(() => {
          this.pushedTiles.delete(keyStr);
        }, 30000);
      }
    } catch (e) {
      console.warn('Failed to fetch pushed tile:', e);
    }
  }

  close(): void {
    this.pushStream?.cancel();
    this.pushStream = null;
    this.pushedTiles.clear();
    this.pendingRequests.clear();
  }

  getPendingCount(): number {
    return this.pendingRequests.size;
  }
}
