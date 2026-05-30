import Piscina from 'piscina';
import path from 'path';
import { fileURLToPath } from 'url';
import { TileData, CompressedTile } from '../types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class CompressionPool {
  private pool: Piscina;

  constructor(options: { maxThreads?: number } = {}) {
    this.pool = new Piscina({
      filename: path.resolve(__dirname, 'DracoCompressor.js'),
      maxThreads: options.maxThreads || Math.max(2, Math.min(8, (process.env.MAX_WORKERS ? parseInt(process.env.MAX_WORKERS) : 4))),
      idleTimeout: 60000
    });
  }

  async compressTile(tile: TileData): Promise<CompressedTile> {
    return this.pool.run({ type: 'compress', data: tile });
  }

  async decompressTile(compressed: CompressedTile): Promise<TileData> {
    return this.pool.run({ type: 'decompress', data: compressed });
  }

  async destroy(): Promise<void> {
    await this.pool.destroy();
  }

  getQueueSize(): number {
    return this.pool.queueSize;
  }

  getThreadsCount(): number {
    return this.pool.threads.length;
  }
}

export const compressionPool = new CompressionPool();
