import { TileKey, TileData, Camera } from '../terrain-engine';
import { TileCache } from './TileCache';
import { TileFetcher } from './TileFetcher';
import { TileScheduler } from './TileScheduler';
import { TileManagerConfig } from './types';
import { vec3 } from 'gl-matrix';

export class TileManager {
  private config: TileManagerConfig;
  private cache: TileCache;
  private fetcher: TileFetcher;
  private scheduler: TileScheduler;
  private camera: Camera | null = null;
  private frustumCulling: boolean = true;
  private maxLOD: number = 16;
  private minLOD: number = 0;
  private visibleTiles: Set<string> = new Set();
  private loadedTiles: Map<string, TileData> = new Map();
  private updateInterval: number = 0;
  private onTileLoaded: ((tile: TileData) => void) | null = null;
  private onTileUnloaded: ((key: TileKey) => void) | null = null;

  constructor(config: Partial<TileManagerConfig> = {}) {
    this.config = {
      baseUrl: config.baseUrl || '/api',
      maxCacheSize: config.maxCacheSize || 1000,
      maxConcurrentRequests: config.maxConcurrentRequests || 8,
      cacheTTL: config.cacheTTL || 300000
    };

    this.cache = new TileCache(this.config.maxCacheSize, this.config.cacheTTL);
    this.fetcher = new TileFetcher(this.config);
    this.scheduler = new TileScheduler(this.cache, this.fetcher, this.config.maxConcurrentRequests);
  }

  async init(): Promise<void> {
    await this.fetcher.setupPushStream();
  }

  setCamera(camera: Camera): void {
    this.camera = camera;
  }

  setLODRange(min: number, max: number): void {
    this.minLOD = Math.max(0, min);
    this.maxLOD = Math.min(16, max);
  }

  setOnTileLoaded(callback: (tile: TileData) => void): void {
    this.onTileLoaded = callback;
  }

  setOnTileUnloaded(callback: (key: TileKey) => void): void {
    this.onTileUnloaded = callback;
  }

  async update(): Promise<void> {
    if (!this.camera) return;

    const desiredTiles = this.computeDesiredTiles();
    const tilesToLoad = new Set<string>();
    const tilesToUnload = new Set(this.visibleTiles);

    for (const tile of desiredTiles) {
      const keyStr = this.keyToString(tile);
      tilesToLoad.add(keyStr);
      tilesToUnload.delete(keyStr);
    }

    for (const keyStr of tilesToUnload) {
      this.unloadTile(keyStr);
    }

    const loadPromises: Promise<void>[] = [];
    for (const keyStr of tilesToLoad) {
      if (!this.loadedTiles.has(keyStr)) {
        const key = this.stringToKey(keyStr);
        const priority = this.computeTilePriority(key);
        loadPromises.push(this.loadTile(key, priority));
      }
    }

    await Promise.all(loadPromises);
    this.visibleTiles = tilesToLoad;
  }

  private computeDesiredTiles(): TileKey[] {
    if (!this.camera) return [];

    const cameraPos = this.camera.getPosition() as unknown as vec3;
    const tiles: TileKey[] = [];

    const viewDistance = this.computeViewDistance();
    const baseLOD = this.computeLODFromDistance(viewDistance);

    const centerTile = this.worldToTile(cameraPos[0], cameraPos[2], baseLOD);

    const radius = Math.max(2, Math.ceil(4 / Math.pow(2, baseLOD / 2)));

    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const x = centerTile.x + dx;
        const y = centerTile.y + dy;
        const lod = centerTile.lod;

        const tilePos = this.tileToWorld(x, y, lod);
        const distance = vec3.distance(cameraPos, tilePos);
        const tileLOD = Math.max(this.minLOD, Math.min(this.maxLOD, this.computeLODFromDistance(distance)));

        if (this.frustumCulling && !this.isTileInFrustum(x, y, tileLOD)) {
          continue;
        }

        tiles.push({ x, y, lod: tileLOD });
      }
    }

    return tiles;
  }

  private computeViewDistance(): number {
    if (!this.camera) return 10000;

    const state = this.camera.getState();
    const pos = state.position as unknown as vec3;
    const target = state.target as unknown as vec3;

    return vec3.distance(pos, target);
  }

  private computeLODFromDistance(distance: number): number {
    if (distance < 1000) return 15;
    if (distance < 2000) return 14;
    if (distance < 4000) return 13;
    if (distance < 8000) return 12;
    if (distance < 16000) return 11;
    if (distance < 32000) return 10;
    if (distance < 64000) return 9;
    if (distance < 128000) return 8;
    if (distance < 256000) return 7;
    if (distance < 512000) return 6;
    if (distance < 1024000) return 5;
    if (distance < 2048000) return 4;
    if (distance < 4096000) return 3;
    if (distance < 8192000) return 2;
    return 1;
  }

  private computeTilePriority(key: TileKey): number {
    if (!this.camera) return 0;

    const cameraPos = this.camera.getPosition() as unknown as vec3;
    const tilePos = this.tileToWorld(key.x, key.y, key.lod);

    const distance = vec3.distance(cameraPos, tilePos);
    const lodBonus = key.lod * 100;

    return lodBonus - distance / 1000;
  }

  private worldToTile(lon: number, lat: number, lod: number): TileKey {
    const n = Math.pow(2, lod);
    const x = Math.floor(((lon + 180) / 360) * n);
    const y = Math.floor(((90 - lat) / 180) * n);
    return { x, y, lod };
  }

  private tileToWorld(x: number, y: number, lod: number): vec3 {
    const n = Math.pow(2, lod);
    const lon = (x / n) * 360 - 180;
    const lat = 90 - (y / n) * 180;
    return vec3.fromValues(lon, 0, lat);
  }

  private isTileInFrustum(x: number, y: number, lod: number): boolean {
    return true;
  }

  private async loadTile(key: TileKey, priority: number): Promise<void> {
    try {
      const data = await this.scheduler.requestTile(key, priority);
      this.loadedTiles.set(this.keyToString(key), data);
      this.onTileLoaded?.(data);
    } catch (e) {
      console.warn(`Failed to load tile ${key.lod}/${key.x}/${key.y}:`, e);
    }
  }

  private unloadTile(keyStr: string): void {
    const key = this.stringToKey(keyStr);
    this.loadedTiles.delete(keyStr);
    this.onTileUnloaded?.(key);
  }

  private keyToString(key: TileKey): string {
    return `${key.lod}_${key.x}_${key.y}`;
  }

  private stringToKey(str: string): TileKey {
    const [lod, x, y] = str.split('_').map(Number);
    return { lod, x, y };
  }

  getLoadedTiles(): TileData[] {
    return Array.from(this.loadedTiles.values());
  }

  preloadTiles(keys: TileKey[]): void {
    for (const key of keys) {
      this.scheduler.requestTile(key, -100);
    }
  }

  startAutoUpdate(intervalMs: number = 500): void {
    this.stopAutoUpdate();
    this.updateInterval = window.setInterval(() => this.update(), intervalMs);
  }

  stopAutoUpdate(): void {
    if (this.updateInterval) {
      clearInterval(this.updateInterval);
      this.updateInterval = 0;
    }
  }

  destroy(): void {
    this.stopAutoUpdate();
    this.fetcher.close();
    this.cache.clear();
    this.loadedTiles.clear();
    this.visibleTiles.clear();
  }
}
