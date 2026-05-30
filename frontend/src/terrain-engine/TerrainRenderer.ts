import { gpuContext } from './WebGPUContext';
import { Camera } from './Camera';
import { TileData, GPUBuffers, TerrainTile, TileKey } from './types';
import { LODComputer } from './LODComputer';
import { terrainVertexShader, terrainFragmentShader } from './shaders/lodCompute.wgsl';
import { mat4 } from 'gl-matrix';

export class TerrainRenderer {
  private camera: Camera;
  private lodComputer: LODComputer;
  private tiles: Map<string, TerrainTile> = new Map();
  private visibleTiles: Set<string> = new Set();
  private renderPipeline: GPURenderPipeline | null = null;
  private uniformBuffer: GPUBuffer | null = null;
  private bindGroupLayout: GPUBindGroupLayout | null = null;
  private heightScale: number = 1.0;
  private animationFrame: number = 0;
  private lastLODUpdate: number = 0;
  private lodUpdateInterval: number = 100;
  private onTileLODChange?: (key: TileKey, targetLOD: number, shouldRefine: boolean, shouldSimplify: boolean) => void;

  constructor() {
    this.camera = new Camera();
    this.lodComputer = new LODComputer();
  }

  async init(): Promise<void> {
    await this.lodComputer.init();
    this.createRenderPipeline();
    this.setupInputHandlers();
  }

  setOnTileLODChange(callback: (key: TileKey, targetLOD: number, shouldRefine: boolean, shouldSimplify: boolean) => void): void {
    this.onTileLODChange = callback;
  }

  private createRenderPipeline(): void {
    const device = gpuContext.getDevice();
    const format = gpuContext.getFormat();

    this.bindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' }
        }
      ]
    });

    const pipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.bindGroupLayout]
    });

    this.renderPipeline = device.createRenderPipeline({
      layout: pipelineLayout,
      vertex: {
        module: device.createShaderModule({ code: terrainVertexShader }),
        entryPoint: 'main',
        buffers: [
          {
            arrayStride: 12,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' }
            ]
          },
          {
            arrayStride: 12,
            attributes: [
              { shaderLocation: 1, offset: 0, format: 'float32x3' }
            ]
          },
          {
            arrayStride: 8,
            attributes: [
              { shaderLocation: 2, offset: 0, format: 'float32x2' }
            ]
          }
        ]
      },
      fragment: {
        module: device.createShaderModule({ code: terrainFragmentShader }),
        entryPoint: 'main',
        targets: [{ format }]
      },
      primitive: {
        topology: 'triangle-list',
        cullMode: 'back',
        frontFace: 'ccw'
      },
      depthStencil: {
        depthWriteEnabled: true,
        depthCompare: 'less',
        format: 'depth24plus'
      }
    });

    this.uniformBuffer = gpuContext.createUniformBuffer(256);
  }

  private setupInputHandlers(): void {
    const canvas = gpuContext.getCanvas();
    let isDragging = false;
    let lastX = 0;
    let lastY = 0;

    canvas.addEventListener('mousedown', (e) => {
      isDragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    });

    canvas.addEventListener('mouseup', () => {
      isDragging = false;
    });

    canvas.addEventListener('mousemove', (e) => {
      if (!isDragging) return;

      const deltaX = e.clientX - lastX;
      const deltaY = e.clientY - lastY;

      if (e.button === 0) {
        this.camera.orbit(deltaX, deltaY);
      } else if (e.button === 2) {
        this.camera.pan(deltaX, deltaY);
      }

      lastX = e.clientX;
      lastY = e.clientY;
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.camera.zoom(e.deltaY);
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  addTile(tileData: TileData): void {
    const key = this.tileKeyToString(tileData.key);
    if (this.tiles.has(key)) return;

    const buffers = this.createTileBuffers(tileData);

    this.tiles.set(key, {
      key: tileData.key,
      data: tileData,
      buffers,
      loaded: true,
      loading: false
    });
  }

  private createTileBuffers(tileData: TileData): GPUBuffers {
    const device = gpuContext.getDevice();

    const uvs = new Float32Array((tileData.vertices.length / 3) * 2);
    for (let i = 0; i < tileData.vertices.length / 3; i++) {
      const lon = tileData.vertices[i * 3];
      const lat = tileData.vertices[i * 3 + 2];
      uvs[i * 2] = (lon - tileData.bounds.minLon) / (tileData.bounds.maxLon - tileData.bounds.minLon);
      uvs[i * 2 + 1] = (lat - tileData.bounds.minLat) / (tileData.bounds.maxLat - tileData.bounds.minLat);
    }

    return {
      vertexBuffer: gpuContext.createVertexBuffer(tileData.vertices),
      normalBuffer: gpuContext.createVertexBuffer(tileData.normals),
      indexBuffer: gpuContext.createIndexBuffer(tileData.indices),
      uniformBuffer: gpuContext.createUniformBuffer(256)
    };
  }

  removeTile(key: TileKey): void {
    const keyStr = this.tileKeyToString(key);
    const tile = this.tiles.get(keyStr);
    if (tile) {
      tile.buffers?.vertexBuffer.destroy();
      tile.buffers?.normalBuffer.destroy();
      tile.buffers?.indexBuffer.destroy();
      tile.buffers?.uniformBuffer.destroy();
      this.tiles.delete(keyStr);
    }
  }

  private tileKeyToString(key: TileKey): string {
    return `${key.lod}_${key.x}_${key.y}`;
  }

  async updateLODAndVisibility(): Promise<void> {
    const now = performance.now();
    if (now - this.lastLODUpdate < this.lodUpdateInterval) return;
    this.lastLODUpdate = now;

    const canvas = gpuContext.getCanvas();
    const aspect = canvas.width / canvas.height;
    const viewProj = this.camera.getViewProjMatrix(aspect);
    const cameraPos = this.camera.getPosition();

    const allTiles = this.getLoadedTiles();
    if (allTiles.length === 0) return;

    const lodResults = await this.lodComputer.computeLOD(
      allTiles,
      viewProj,
      cameraPos,
      this.camera.getFov(),
      canvas.height
    );

    this.visibleTiles.clear();
    for (const result of lodResults) {
      const keyStr = this.tileKeyToString(result.key);
      if (result.isVisible) {
        this.visibleTiles.add(keyStr);
      }
      if ((result.shouldRefine || result.shouldSimplify) && this.onTileLODChange) {
        this.onTileLODChange(result.key, result.targetLOD, result.shouldRefine, result.shouldSimplify);
      }
    }
  }

  render(): void {
    const canvas = gpuContext.getCanvas();
    const device = gpuContext.getDevice();
    const aspect = canvas.width / canvas.height;

    const viewProj = this.camera.getViewProjMatrix(aspect);
    const cameraPos = this.camera.getPosition();

    this.updateLODAndVisibility();

    this.animationFrame = requestAnimationFrame(() => this.render());

    const commandEncoder = device.createCommandEncoder();
    const textureView = gpuContext.getCurrentTexture().createView();

    const depthTexture = device.createTexture({
      size: [canvas.width, canvas.height],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT
    });

    const renderPass = commandEncoder.beginRenderPass({
      colorAttachments: [
        {
          view: textureView,
          clearValue: { r: 0.1, g: 0.15, b: 0.2, a: 1 },
          loadOp: 'clear',
          storeOp: 'store'
        }
      ],
      depthStencilAttachment: {
        view: depthTexture.createView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store'
      }
    });

    renderPass.setPipeline(this.renderPipeline!);

    for (const [keyStr, tile] of this.tiles.entries()) {
      if (!tile.buffers || !tile.loaded) continue;
      if (!this.visibleTiles.has(keyStr)) continue;

      const modelMatrix = this.computeTileModelMatrix(tile.data);

      const uniformData = new Float32Array(64);
      for (let i = 0; i < 16; i++) {
        uniformData[i] = viewProj[i];
        uniformData[16 + i] = modelMatrix[i];
      }
      uniformData[32] = this.heightScale;

      device.queue.writeBuffer(this.uniformBuffer!, 0, uniformData);

      const bindGroup = device.createBindGroup({
        layout: this.bindGroupLayout!,
        entries: [
          { binding: 0, resource: { buffer: this.uniformBuffer! } }
        ]
      });

      renderPass.setBindGroup(0, bindGroup);
      renderPass.setVertexBuffer(0, tile.buffers.vertexBuffer);
      renderPass.setVertexBuffer(1, tile.buffers.normalBuffer);
      renderPass.setIndexBuffer(tile.buffers.indexBuffer, 'uint32');
      renderPass.drawIndexed(tile.data.indices.length);
    }

    renderPass.end();
    device.queue.submit([commandEncoder.finish()]);
    depthTexture.destroy();
  }

  private computeTileModelMatrix(tileData: TileData): mat4 {
    const model = mat4.create();
    const centerX = (tileData.bounds.minLon + tileData.bounds.maxLon) / 2;
    const centerZ = (tileData.bounds.minLat + tileData.bounds.maxLat) / 2;

    mat4.translate(model, model, [centerX, 0, centerZ]);

    return model;
  }

  startRendering(): void {
    this.render();
  }

  stopRendering(): void {
    cancelAnimationFrame(this.animationFrame);
  }

  getCamera(): Camera {
    return this.camera;
  }

  setHeightScale(scale: number): void {
    this.heightScale = scale;
  }

  getLoadedTiles(): TileData[] {
    return Array.from(this.tiles.values())
      .filter(t => t.loaded)
      .map(t => t.data);
  }

  destroy(): void {
    this.stopRendering();
    for (const tile of this.tiles.values()) {
      tile.buffers?.vertexBuffer.destroy();
      tile.buffers?.normalBuffer.destroy();
      tile.buffers?.indexBuffer.destroy();
      tile.buffers?.uniformBuffer.destroy();
    }
    this.tiles.clear();
    this.uniformBuffer?.destroy();
  }
}
