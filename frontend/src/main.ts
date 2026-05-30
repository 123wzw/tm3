import { gpuContext, TerrainRenderer, TileData, TileKey } from './terrain-engine';
import { TileManager } from './tile-manager';
import { ProfileService, ProfileChart, ProfileLineTool, ProfilePoint } from './profile-analyzer';

class App {
  private terrainRenderer!: TerrainRenderer;
  private tileManager!: TileManager;
  private profileService!: ProfileService;
  private profileChart!: ProfileChart;
  private profileLineTool!: ProfileLineTool;
  private profileMode: boolean = false;
  private frameCount: number = 0;
  private lastFpsUpdate: number = 0;

  async init(): Promise<void> {
    const terrainCanvas = document.getElementById('terrainCanvas') as HTMLCanvasElement;
    const overlayCanvas = document.getElementById('overlayCanvas') as HTMLCanvasElement;
    const profileCanvas = document.getElementById('profileCanvas') as HTMLCanvasElement;

    this.resizeCanvas(terrainCanvas);
    this.resizeCanvas(overlayCanvas);
    this.resizeCanvas(profileCanvas, 360, 240);

    try {
      await gpuContext.init(terrainCanvas);
    } catch (e) {
      this.showError('WebGPU 初始化失败: ' + (e as Error).message);
      return;
    }

    this.terrainRenderer = new TerrainRenderer();
    await this.terrainRenderer.init();

    this.tileManager = new TileManager({
      baseUrl: '/api',
      maxConcurrentRequests: 8
    });
    this.tileManager.setCamera(this.terrainRenderer.getCamera());
    this.tileManager.setOnTileLoaded(this.onTileLoaded.bind(this));
    this.tileManager.setOnTileUnloaded(this.onTileUnloaded.bind(this));
    await this.tileManager.init();

    this.profileService = new ProfileService('/api');
    this.profileChart = new ProfileChart(profileCanvas);
    this.profileChart.render();

    this.profileLineTool = new ProfileLineTool(overlayCanvas);
    this.profileLineTool.setWorldToScreen(this.worldToScreen.bind(this));
    this.profileLineTool.setScreenToWorld(this.screenToWorld.bind(this));
    this.profileLineTool.setOnLineComplete(this.onProfileLineComplete.bind(this));

    this.setupEventListeners();
    this.startDemo();
    this.updateHUD();
  }

  private resizeCanvas(canvas: HTMLCanvasElement, width?: number, height?: number): void {
    const dpr = window.devicePixelRatio || 1;
    const w = width || canvas.clientWidth;
    const h = height || canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
  }

  private setupEventListeners(): void {
    window.addEventListener('resize', () => {
      const terrainCanvas = document.getElementById('terrainCanvas') as HTMLCanvasElement;
      const overlayCanvas = document.getElementById('overlayCanvas') as HTMLCanvasElement;
      this.resizeCanvas(terrainCanvas);
      this.resizeCanvas(overlayCanvas);
    });

    document.getElementById('profileBtn')?.addEventListener('click', () => {
      this.profileMode = !this.profileMode;
      const btn = document.getElementById('profileBtn')!;
      if (this.profileMode) {
        btn.classList.remove('btn-secondary');
        btn.classList.add('btn-primary');
        btn.textContent = '📏 退出剖面';
        this.profileLineTool.startDrawing();
      } else {
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-secondary');
        btn.textContent = '📏 剖面分析';
        this.profileLineTool.stopDrawing();
      }
    });

    document.getElementById('resetBtn')?.addEventListener('click', () => {
      this.terrainRenderer.getCamera().setPosition(0, 10000, 10000);
      this.terrainRenderer.getCamera().setTarget(0, 0, 0);
    });
  }

  private onTileLoaded(tile: TileData): void {
    this.terrainRenderer.addTile(tile);
  }

  private onTileUnloaded(key: TileKey): void {
    this.terrainRenderer.removeTile(key);
  }

  private async onProfileLineComplete(line: any): Promise<void> {
    const profileChart = this.profileChart;
    profileChart.clear();

    this.updateProfileInfo({
      minElevation: 0,
      maxElevation: 0,
      totalDistance: 0,
      points: []
    });

    const points = [line.start, ...line.waypoints, line.end];
    
    let sampleCount = 0;
    await this.profileService.requestProfile(
      { points, sampleDistance: 50 },
      (point: ProfilePoint) => {
        profileChart.addPoint(point);
        sampleCount++;
        document.getElementById('sampleCount')!.textContent = String(sampleCount);
      },
      (result) => {
        profileChart.setData(result);
        this.updateProfileInfo(result);
      },
      (error) => {
        console.error('Profile error:', error);
      }
    );
  }

  private updateProfileInfo(result: any): void {
    document.getElementById('minElevation')!.textContent = 
      result.minElevation !== undefined ? `${Math.round(result.minElevation)} m` : '-- m';
    document.getElementById('maxElevation')!.textContent = 
      result.maxElevation !== undefined ? `${Math.round(result.maxElevation)} m` : '-- m';
    document.getElementById('totalDistance')!.textContent = 
      result.totalDistance !== undefined 
        ? (result.totalDistance >= 1000 
          ? `${(result.totalDistance / 1000).toFixed(2)} km` 
          : `${Math.round(result.totalDistance)} m`)
        : '-- m';
    document.getElementById('sampleCount')!.textContent = 
      result.points ? String(result.points.length) : '0';
  }

  private worldToScreen(lon: number, lat: number): { x: number; y: number } {
    return {
      x: ((lon + 180) / 360) * window.innerWidth,
      y: ((90 - lat) / 180) * window.innerHeight
    };
  }

  private screenToWorld(x: number, y: number): { lon: number; lat: number } {
    return {
      lon: (x / window.innerWidth) * 360 - 180,
      lat: 90 - (y / window.innerHeight) * 180
    };
  }

  private startDemo(): void {
    this.generateSampleTiles();
    this.terrainRenderer.startRendering();
    this.tileManager.startAutoUpdate(500);
  }

  private generateSampleTiles(): void {
    const centerLod = 8;
    const centerX = 128;
    const centerY = 128;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const key: TileKey = {
          lod: centerLod,
          x: centerX + dx,
          y: centerY + dy
        };

        const size = 64;
        const vertices = new Float32Array(size * size * 3);
        const normals = new Float32Array(size * size * 3);
        const indices = new Uint32Array((size - 1) * (size - 1) * 6);

        const tileLon = -180 + (centerX + dx) * (360 / Math.pow(2, centerLod));
        const tileLat = 90 - (centerY + dy + 1) * (180 / Math.pow(2, centerLod));
        const tileSize = 360 / Math.pow(2, centerLod);

        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const idx = (y * size + x) * 3;
            const lon = tileLon + (x / (size - 1)) * tileSize;
            const lat = tileLat + (y / (size - 1)) * tileSize;
            const height = Math.sin(lon * 0.5) * Math.cos(lat * 0.5) * 500 +
                          Math.sin(lon * 0.2) * Math.cos(lat * 0.2) * 300;

            vertices[idx] = lon;
            vertices[idx + 1] = height;
            vertices[idx + 2] = lat;

            normals[idx] = 0;
            normals[idx + 1] = 1;
            normals[idx + 2] = 0;
          }
        }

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

        this.terrainRenderer.addTile({
          key,
          vertices,
          normals,
          indices,
          bounds: {
            minLon: tileLon,
            maxLon: tileLon + tileSize,
            minLat: tileLat,
            maxLat: tileLat + tileSize,
            minHeight: -500,
            maxHeight: 1000
          }
        });
      }
    }
  }

  private updateHUD(): void {
    const now = performance.now();
    this.frameCount++;

    if (now - this.lastFpsUpdate >= 1000) {
      const fps = Math.round((this.frameCount * 1000) / (now - this.lastFpsUpdate));
      document.getElementById('fps')!.textContent = String(fps);
      this.frameCount = 0;
      this.lastFpsUpdate = now;
    }

    const tiles = this.terrainRenderer.getLoadedTiles();
    document.getElementById('tileCount')!.textContent = String(tiles.length);

    if (tiles.length > 0) {
      const avgLOD = tiles.reduce((sum, t) => sum + t.key.lod, 0) / tiles.length;
      document.getElementById('currentLOD')!.textContent = avgLOD.toFixed(1);
    }

    const camera = this.terrainRenderer.getCamera();
    const pos = camera.getPosition();
    const target = camera.getState().target;
    const distance = Math.sqrt(
      Math.pow(pos[0] - target[0], 2) +
      Math.pow(pos[1] - target[1], 2) +
      Math.pow(pos[2] - target[2], 2)
    );
    document.getElementById('cameraDistance')!.textContent = 
      distance >= 1000 ? `${(distance / 1000).toFixed(1)}km` : `${Math.round(distance)}m`;

    requestAnimationFrame(() => this.updateHUD());
  }

  private showError(message: string): void {
    const status = document.getElementById('statusText')!;
    status.textContent = message;
    status.style.color = '#ef4444';
    
    const indicator = document.querySelector('.status-indicator')!;
    indicator.className = 'status-indicator';
    indicator.style.background = '#ef4444';
  }
}

const app = new App();
app.init().catch(err => {
  console.error('Failed to initialize app:', err);
});
