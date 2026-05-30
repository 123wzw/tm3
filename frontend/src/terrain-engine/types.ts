export interface TileKey {
  x: number;
  y: number;
  lod: number;
}

export interface TileData {
  key: TileKey;
  vertices: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  bounds: TileBounds;
  roughness?: number;
}

export interface TileBounds {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  minHeight: number;
  maxHeight: number;
}

export interface CameraState {
  position: Float32Array;
  target: Float32Array;
  up: Float32Array;
  fov: number;
  near: number;
  far: number;
}

export interface GPUBuffers {
  vertexBuffer: GPUBuffer;
  normalBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  uniformBuffer: GPUBuffer;
}

export interface ComputeResources {
  pipeline: GPUComputePipeline;
  bindGroup: GPUBindGroup;
  inputBuffer: GPUBuffer;
  outputBuffer: GPUBuffer;
  uniformBuffer: GPUBuffer;
}

export interface RenderResources {
  pipeline: GPURenderPipeline;
  bindGroup: GPUBindGroup;
}

export interface TerrainTile {
  key: TileKey;
  data: TileData;
  buffers: GPUBuffers | null;
  loaded: boolean;
  loading: boolean;
}
