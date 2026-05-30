import { TileKey, TileData } from '../terrain-engine';
import { TileCache } from './TileCache';
import { TileFetcher } from './TileFetcher';
import { TileRequest } from './types';

export class TileScheduler {
  private cache: TileCache;
  private fetcher: TileFetcher;
  private requestQueue: TileRequest[] = [];
  private maxConcurrent: number;
  private activeRequests: number = 0;
  private processing: boolean = false;

  constructor(cache: TileCache, fetcher: TileFetcher, maxConcurrent: number = 8) {
    this.cache = cache;
    this.fetcher = fetcher;
    this.maxConcurrent = maxConcurrent;
  }

  requestTile(key: TileKey, priority: number = 0): Promise<TileData> {
    const cached = this.cache.get(key);
    if (cached) {
      return Promise.resolve(cached);
    }

    return new Promise((resolve, reject) => {
      const existing = this.requestQueue.find(
        r => r.key.x === key.x && r.key.y === key.y && r.key.lod === key.lod
      );

      if (existing) {
        existing.priority = Math.max(existing.priority, priority);
        const originalResolve = existing.resolve;
        const originalReject = existing.reject;

        existing.resolve = (data) => {
          originalResolve(data);
          resolve(data);
        };
        existing.reject = (err) => {
          originalReject(err);
          reject(err);
        };
      } else {
        this.requestQueue.push({ key, priority, resolve, reject });
      }

      this.processQueue();
    });
  }

  private async processQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;

    while (this.requestQueue.length > 0 && this.activeRequests < this.maxConcurrent) {
      this.requestQueue.sort((a, b) => b.priority - a.priority);

      const request = this.requestQueue.shift()!;
      this.activeRequests++;

      try {
        const data = await this.fetcher.fetchTile(request.key);
        this.cache.put(request.key, data);
        request.resolve(data);
      } catch (error) {
        request.reject(error as Error);
      } finally {
        this.activeRequests--;
      }
    }

    this.processing = false;

    if (this.requestQueue.length > 0) {
      setTimeout(() => this.processQueue(), 0);
    }
  }

  cancelRequests(filter?: (key: TileKey) => boolean): void {
    if (filter) {
      this.requestQueue = this.requestQueue.filter(r => {
        if (!filter(r.key)) {
          r.reject(new Error('Request cancelled'));
          return false;
        }
        return true;
      });
    } else {
      this.requestQueue.forEach(r => r.reject(new Error('Request cancelled')));
      this.requestQueue = [];
    }
  }

  setMaxConcurrent(max: number): void {
    this.maxConcurrent = max;
    this.processQueue();
  }

  getQueueLength(): number {
    return this.requestQueue.length;
  }

  getActiveCount(): number {
    return this.activeRequests;
  }
}
