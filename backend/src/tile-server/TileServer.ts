import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { TilePyramid } from './TilePyramid';
import { compressionPool } from '../compression-worker/CompressionPool';
import { TileKey, TileData } from '../types';
import path from 'path';
import fs from 'fs/promises';

interface TileRequestParams {
  lod: number;
  x: number;
  y: number;
}

export class TileServer {
  private pyramid: TilePyramid;
  private cache: Map<string, Buffer> = new Map();
  private cacheDir: string;
  private maxCacheSize: number = 1000;

  constructor(config?: { cacheDir?: string; maxLOD?: number; tileSize?: number }) {
    this.pyramid = new TilePyramid({
      maxLOD: config?.maxLOD || 16,
      tileSize: config?.tileSize || 256
    });
    this.cacheDir = config?.cacheDir || path.join(process.cwd(), 'data', 'tile-cache');
  }

  async init(): Promise<void> {
    try {
      await fs.mkdir(this.cacheDir, { recursive: true });
    } catch (e) {
      console.warn('Could not create cache directory:', e);
    }
  }

  registerRoutes(fastify: FastifyInstance): void {
    fastify.get('/tiles/:lod/:x/:y', this.getTile.bind(this));
    fastify.get('/tiles/stream', this.getTileStream.bind(this));
    fastify.get('/tiles/:lod/:x/:y/children', this.getTileChildren.bind(this));
  }

  private async getTile(
    request: FastifyRequest<{ Params: TileRequestParams }>,
    reply: FastifyReply
  ): Promise<void> {
    const { lod, x, y } = request.params;
    const key: TileKey = { x, y, lod };

    if (!this.pyramid.isValidTile(key)) {
      reply.code(404).send({ error: 'Invalid tile coordinates' });
      return;
    }

    try {
      const tileData = await this.generateOrGetTile(key);
      const compressed = await compressionPool.compressTile(tileData);

      const serialized = this.serializeTile(tileData, compressed.data);

      reply
        .header('Content-Type', 'application/octet-stream')
        .header('Content-Disposition', `attachment; filename="tile_${lod}_${x}_${y}.bin"`)
        .header('Cache-Control', 'public, max-age=86400')
        .header('X-Tile-Vertex-Count', String(tileData.vertices.length / 3))
        .header('X-Tile-Index-Count', String(tileData.indices.length))
        .send(serialized);

      this.pushRelatedTiles(request, reply, key);
    } catch (error) {
      console.error('Tile generation error:', error);
      reply.code(500).send({ error: 'Failed to generate tile' });
    }
  }

  private async pushRelatedTiles(
    request: FastifyRequest,
    reply: FastifyReply,
    key: TileKey
  ): Promise<void> {
    try {
      const enablePush = request.headers['x-enable-push'] === 'true';
      if (!enablePush) return;

      const children = this.pyramid.getChildTiles(key);
      for (const childKey of children.slice(0, 2)) {
        try {
          const tileData = await this.generateOrGetTile(childKey);
          const compressed = await compressionPool.compressTile(tileData);
          const serialized = this.serializeTile(tileData, compressed.data);

          reply.push(`/api/tiles/${childKey.lod}/${childKey.x}/${childKey.y}`, (err: any, stream: any) => {
            if (!err && stream) {
              stream.end(serialized);
            }
          });
        } catch {}
      }
    } catch (e) {
      console.warn('HTTP/2 push not available or failed:', e);
    }
  }

  private async getTileStream(
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    reply
      .header('Content-Type', 'text/event-stream')
      .header('Cache-Control', 'no-cache')
      .header('Connection', 'keep-alive');

    const stream = new (require('stream').Readable)({
      read() {}
    });

    reply.send(stream);

    const heartbeat = setInterval(() => {
      stream.push(`: keepalive\n\n`);
    }, 30000);

    request.socket.on('close', () => {
      clearInterval(heartbeat);
    });
  }

  private async getTileChildren(
    request: FastifyRequest<{ Params: TileRequestParams }>,
    reply: FastifyReply
  ): Promise<void> {
    const { lod, x, y } = request.params;
    const key: TileKey = { x, y, lod };

    const children = this.pyramid.getChildTiles(key);
    reply.send({
      parent: key,
      children: children.map(k => ({
        ...k,
        url: `/api/tiles/${k.lod}/${k.x}/${k.y}`
      }))
    });
  }

  private async generateOrGetTile(key: TileKey): Promise<TileData> {
    const cacheKey = `${key.lod}_${key.x}_${key.y}`;

    const cached = this.cache.get(cacheKey);
    if (cached) {
      return this.deserializeTileData(cached, key);
    }

    try {
      const diskCache = await this.readTileFromDisk(key);
      if (diskCache) {
        this.cache.set(cacheKey, diskCache);
        return this.deserializeTileData(diskCache, key);
      }
    } catch {}

    const tileData = this.pyramid.generateTileMesh(key);
    const serialized = this.serializeTileDataOnly(tileData);

    if (this.cache.size >= this.maxCacheSize) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) this.cache.delete(firstKey);
    }
    this.cache.set(cacheKey, serialized);

    this.writeTileToDisk(key, serialized).catch(() => {});

    return tileData;
  }

  private serializeTile(tileData: TileData, dracoData: Buffer): Buffer {
    const magic = 0x454C4954;
    const version = 2;

    const headerSize = 4 + 1 + 4 + 4 + 40 + 4;
    const vertexCount = tileData.vertices.length / 3;
    const indexCount = tileData.indices.length;

    const bounds = tileData.bounds;
    const boundsBuffer = Buffer.alloc(40);
    boundsBuffer.writeDoubleLE(bounds.minLon, 0);
    boundsBuffer.writeDoubleLE(bounds.maxLon, 8);
    boundsBuffer.writeDoubleLE(bounds.minLat, 16);
    boundsBuffer.writeDoubleLE(bounds.maxLat, 24);
    boundsBuffer.writeFloatLE(bounds.minHeight, 32);
    boundsBuffer.writeFloatLE(bounds.maxHeight, 36);

    const totalSize = headerSize + dracoData.length;
    const buffer = Buffer.alloc(totalSize);

    buffer.writeUInt32LE(magic, 0);
    buffer.writeUInt8(version, 4);
    buffer.writeUInt32LE(vertexCount, 5);
    buffer.writeUInt32LE(indexCount, 9);
    boundsBuffer.copy(buffer, 13);
    buffer.writeFloatLE(tileData.roughness, 53);
    dracoData.copy(buffer, headerSize);

    return buffer;
  }

  private serializeTileDataOnly(tileData: TileData): Buffer {
    const vertexBuffer = Buffer.from(tileData.vertices.buffer);
    const normalBuffer = Buffer.from(tileData.normals.buffer);
    const indexBuffer = Buffer.from(tileData.indices.buffer);
    const boundsBuffer = Buffer.alloc(40);
    const roughnessBuffer = Buffer.alloc(4);

    const bounds = tileData.bounds;
    boundsBuffer.writeDoubleLE(bounds.minLon, 0);
    boundsBuffer.writeDoubleLE(bounds.maxLon, 8);
    boundsBuffer.writeDoubleLE(bounds.minLat, 16);
    boundsBuffer.writeDoubleLE(bounds.maxLat, 24);
    boundsBuffer.writeFloatLE(bounds.minHeight, 32);
    boundsBuffer.writeFloatLE(bounds.maxHeight, 36);
    roughnessBuffer.writeFloatLE(tileData.roughness, 0);

    return Buffer.concat([boundsBuffer, roughnessBuffer, vertexBuffer, normalBuffer, indexBuffer]);
  }

  private deserializeTileData(buffer: Buffer, key: TileKey): TileData {
    const bounds = {
      minLon: buffer.readDoubleLE(0),
      maxLon: buffer.readDoubleLE(8),
      minLat: buffer.readDoubleLE(16),
      maxLat: buffer.readDoubleLE(24),
      minHeight: buffer.readFloatLE(32),
      maxHeight: buffer.readFloatLE(36)
    };

    let offset = 40;
    const roughness = buffer.readFloatLE(offset);
    offset += 4;

    const vertexCount = (buffer.length - offset) / (4 * 3 + 4 * 3 + 4);

    const vertices = new Float32Array(buffer.buffer, buffer.byteOffset + offset, vertexCount * 3);
    offset += vertexCount * 3 * 4;

    const normals = new Float32Array(buffer.buffer, buffer.byteOffset + offset, vertexCount * 3);
    offset += vertexCount * 3 * 4;

    const indices = new Uint32Array(buffer.buffer, buffer.byteOffset + offset, vertexCount * 2);

    return {
      key,
      vertices: new Float32Array(vertices),
      normals: new Float32Array(normals),
      indices: new Uint32Array(indices),
      bounds,
      roughness
    };
  }

  private async readTileFromDisk(key: TileKey): Promise<Buffer | null> {
    const filePath = path.join(this.cacheDir, `${key.lod}`, `${key.x}`, `${key.y}.tile`);
    try {
      return await fs.readFile(filePath);
    } catch {
      return null;
    }
  }

  private async writeTileToDisk(key: TileKey, data: Buffer): Promise<void> {
    const dirPath = path.join(this.cacheDir, `${key.lod}`, `${key.x}`);
    const filePath = path.join(dirPath, `${key.y}.tile`);

    try {
      await fs.mkdir(dirPath, { recursive: true });
      await fs.writeFile(filePath, data);
    } catch (e) {
      console.warn('Failed to write tile to disk:', e);
    }
  }

  getPyramid(): TilePyramid {
    return this.pyramid;
  }

  clearCache(): void {
    this.cache.clear();
  }

  getCacheSize(): number {
    return this.cache.size;
  }
}
