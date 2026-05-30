import { gpuContext } from './WebGPUContext';
import { TileKey, TileData } from './types';
import { mat4, vec4 } from 'gl-matrix';

interface LODResult {
  key: TileKey;
  targetLOD: number;
  shouldRefine: boolean;
  shouldSimplify: boolean;
  isVisible: boolean;
}

const TILE_INPUT_SIZE = 4 * 6 + 4 * 3 + 4 + 4;
const TILE_OUTPUT_SIZE = 4 * 4;

function extractFrustumPlanes(viewProj: mat4): Float32Array {
  const planes = new Float32Array(24);

  for (let i = 0; i < 4; i++) {
    planes[0 + i] = viewProj[3 + i * 4] + viewProj[0 + i * 4];
    planes[4 + i] = viewProj[3 + i * 4] - viewProj[0 + i * 4];
    planes[8 + i] = viewProj[3 + i * 4] + viewProj[1 + i * 4];
    planes[12 + i] = viewProj[3 + i * 4] - viewProj[1 + i * 4];
    planes[16 + i] = viewProj[3 + i * 4] + viewProj[2 + i * 4];
    planes[20 + i] = viewProj[3 + i * 4] - viewProj[2 + i * 4];
  }

  for (let p = 0; p < 6; p++) {
    const len = Math.sqrt(
      planes[p * 4] ** 2 +
      planes[p * 4 + 1] ** 2 +
      planes[p * 4 + 2] ** 2
    );
    for (let i = 0; i < 4; i++) {
      planes[p * 4 + i] /= len;
    }
  }

  return planes;
}

function generateLODShader(workgroupSize: number): string {
  return /* wgsl */ `
struct TileInput {
  bounds: vec4<f32>,
  heightBounds: vec2<f32>,
  center: vec3<f32>,
  currentLOD: u32,
  roughness: f32,
}

struct TileOutput {
  targetLOD: u32,
  shouldRefine: u32,
  shouldSimplify: u32,
  isVisible: u32,
}

struct CameraUniform {
  viewProj: mat4x4<f32>,
  position: vec3<f32>,
  fov: f32,
  screenHeight: u32,
  padding: u32,
  frustumPlanes: array<vec4<f32>, 6>,
}

@group(0) @binding(0) var<storage, read> inputTiles: array<TileInput>;
@group(0) @binding(1) var<storage, read_write> outputTiles: array<TileOutput>;
@group(0) @binding(2) var<uniform> camera: CameraUniform;

const MAX_LOD: u32 = 16u;
const MIN_SCREEN_ERROR: f32 = 2.0;
const MAX_ROUGHNESS: f32 = 500.0;

fn isBoxInFrustum(
  boxMin: vec3<f32>,
  boxMax: vec3<f32>
) -> bool {
  var boxCenter = (boxMin + boxMax) * 0.5;
  var boxExtents = boxMax - boxCenter;

  for (var p: u32 = 0u; p < 6u; p++) {
    var plane = camera.frustumPlanes[p];
    var planeNormal = plane.xyz;
    var planeDist = plane.w;

    var centerDistance = dot(planeNormal, boxCenter) + planeDist;
    
    var extentsProjection = 
      abs(boxExtents.x * planeNormal.x) +
      abs(boxExtents.y * planeNormal.y) +
      abs(boxExtents.z * planeNormal.z);

    if (centerDistance + extentsProjection < 0.0) {
      return false;
    }
  }

  return true;
}

fn calculateScreenSpaceError(
  tileCenter: vec3<f32>,
  tileBounds: vec4<f32>,
  lod: u32,
  roughness: f32
) -> f32 {
  var toTile = tileCenter - camera.position;
  var distance = length(toTile);
  
  if (distance < 1.0) {
    return 1000.0;
  }
  
  var tileWorldSize = (tileBounds.y - tileBounds.x) / f32(pow(2.0, f32(lod)));
  
  var roughnessFactor = 1.0 + (roughness / MAX_ROUGHNESS) * 2.0;
  roughnessFactor = clamp(roughnessFactor, 1.0, 3.0);
  
  var heightError = tileWorldSize * 0.5 * roughnessFactor;
  
  var halfFov = camera.fov * 0.5;
  var screenHeight = f32(camera.screenHeight);
  var projectedError = (heightError * screenHeight) / (distance * tan(halfFov));
  
  return projectedError;
}

@compute @workgroup_size(${workgroupSize})
fn main(@builtin(global_invocation_id) global_id: vec3<u32>) {
  let tileIndex = global_id.x;
  
  if (tileIndex >= arrayLength(&inputTiles)) {
    return;
  }
  
  let input = inputTiles[tileIndex];
  var output: TileOutput;
  
  let boxMin = vec3<f32>(
    input.bounds.x,
    input.heightBounds.x,
    input.bounds.z
  );
  
  let boxMax = vec3<f32>(
    input.bounds.y,
    input.heightBounds.y,
    input.bounds.w
  );
  
  let visible = isBoxInFrustum(boxMin, boxMax);
  output.isVisible = select(0u, 1u, visible);
  
  if (!visible) {
    output.targetLOD = input.currentLOD;
    output.shouldRefine = 0u;
    output.shouldSimplify = 0u;
    outputTiles[tileIndex] = output;
    return;
  }
  
  var screenError = calculateScreenSpaceError(
    input.center,
    input.bounds,
    input.currentLOD,
    input.roughness
  );
  
  output.targetLOD = input.currentLOD;
  output.shouldRefine = 0u;
  output.shouldSimplify = 0u;
  
  if (screenError > MIN_SCREEN_ERROR * 2.0 && input.currentLOD < MAX_LOD) {
    output.targetLOD = input.currentLOD + 1u;
    output.shouldRefine = 1u;
  } else if (screenError < MIN_SCREEN_ERROR * 0.5 && input.currentLOD > 0u) {
    output.targetLOD = input.currentLOD - 1u;
    output.shouldSimplify = 1u;
  }
  
  outputTiles[tileIndex] = output;
}
`;
}

export class LODComputer {
  private pipeline: GPUComputePipeline | null = null;
  private bindGroupLayout: GPUBindGroupLayout | null = null;
  private maxTiles: number = 1024;
  private workgroupSize: number = 64;

  async init(): Promise<void> {
    const device = gpuContext.getDevice();
    
    this.workgroupSize = Math.min(
      gpuContext.getMaxWorkgroupSizeX(),
      64
    );

    this.bindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.COMPUTE,
          buffer: { type: 'read-only-storage' }
        },
        {
          binding: 1,
          visibility: GPUShaderStage.COMPUTE,
          buffer: { type: 'storage' }
        },
        {
          binding: 2,
          visibility: GPUShaderStage.COMPUTE,
          buffer: { type: 'uniform' }
        }
      ]
    });

    const pipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.bindGroupLayout]
    });

    const shaderCode = generateLODShader(this.workgroupSize);

    this.pipeline = device.createComputePipeline({
      layout: pipelineLayout,
      compute: {
        module: device.createShaderModule({ code: shaderCode }),
        entryPoint: 'main'
      }
    });
  }

  computeLOD(
    tiles: TileData[],
    viewProj: mat4,
    cameraPos: Float32Array,
    fov: number,
    screenHeight: number
  ): LODResult[] {
    if (!this.pipeline || tiles.length === 0) {
      return tiles.map(t => ({
        key: t.key,
        targetLOD: t.key.lod,
        shouldRefine: false,
        shouldSimplify: false,
        isVisible: true
      }));
    }

    const device = gpuContext.getDevice();
    const tileCount = Math.min(tiles.length, this.maxTiles);
    const frustumPlanes = extractFrustumPlanes(viewProj);

    const inputBufferSize = tileCount * TILE_INPUT_SIZE;
    const outputBufferSize = tileCount * TILE_OUTPUT_SIZE;
    const cameraUniformSize = 16 * 4 + 3 * 4 + 4 + 4 + 4 + 6 * 4 * 4;

    const inputBuffer = gpuContext.createComputeBuffer(
      inputBufferSize,
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
    );

    const outputBuffer = gpuContext.createComputeBuffer(
      outputBufferSize,
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    );

    const readbackBuffer = gpuContext.createComputeBuffer(
      outputBufferSize,
      GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
    );

    const cameraBuffer = gpuContext.createComputeBuffer(
      cameraUniformSize,
      GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    );

    const inputData = new ArrayBuffer(inputBufferSize);
    const inputView = new DataView(inputData);

    for (let i = 0; i < tileCount; i++) {
      const tile = tiles[i];
      const offset = i * TILE_INPUT_SIZE;

      inputView.setFloat32(offset, tile.bounds.minLon, true);
      inputView.setFloat32(offset + 4, tile.bounds.maxLon, true);
      inputView.setFloat32(offset + 8, tile.bounds.minLat, true);
      inputView.setFloat32(offset + 12, tile.bounds.maxLat, true);
      inputView.setFloat32(offset + 16, tile.bounds.minHeight, true);
      inputView.setFloat32(offset + 20, tile.bounds.maxHeight, true);

      const centerX = (tile.bounds.minLon + tile.bounds.maxLon) / 2;
      const centerY = (tile.bounds.minHeight + tile.bounds.maxHeight) / 2;
      const centerZ = (tile.bounds.minLat + tile.bounds.maxLat) / 2;

      inputView.setFloat32(offset + 24, centerX, true);
      inputView.setFloat32(offset + 28, centerY, true);
      inputView.setFloat32(offset + 32, centerZ, true);

      inputView.setUint32(offset + 36, tile.key.lod, true);
      inputView.setFloat32(offset + 40, tile.roughness ?? 1.0, true);
    }

    device.queue.writeBuffer(inputBuffer, 0, inputData);

    const cameraData = new ArrayBuffer(cameraUniformSize);
    const cameraView = new DataView(cameraData);

    for (let i = 0; i < 16; i++) {
      cameraView.setFloat32(i * 4, viewProj[i], true);
    }

    cameraView.setFloat32(64, cameraPos[0], true);
    cameraView.setFloat32(68, cameraPos[1], true);
    cameraView.setFloat32(72, cameraPos[2], true);
    cameraView.setFloat32(76, fov, true);
    cameraView.setUint32(80, screenHeight, true);
    cameraView.setUint32(84, 0, true);

    for (let i = 0; i < frustumPlanes.length; i++) {
      cameraView.setFloat32(88 + i * 4, frustumPlanes[i], true);
    }

    device.queue.writeBuffer(cameraBuffer, 0, cameraData);

    const bindGroup = device.createBindGroup({
      layout: this.bindGroupLayout!,
      entries: [
        { binding: 0, resource: { buffer: inputBuffer } },
        { binding: 1, resource: { buffer: outputBuffer } },
        { binding: 2, resource: { buffer: cameraBuffer } }
      ]
    });

    const commandEncoder = device.createCommandEncoder();
    const computePass = commandEncoder.beginComputePass();

    computePass.setPipeline(this.pipeline);
    computePass.setBindGroup(0, bindGroup);
    computePass.dispatchWorkgroups(Math.ceil(tileCount / this.workgroupSize));

    computePass.end();

    commandEncoder.copyBufferToBuffer(
      outputBuffer,
      0,
      readbackBuffer,
      0,
      outputBufferSize
    );

    device.queue.submit([commandEncoder.finish()]);

    return new Promise<LODResult[]>(async (resolve) => {
      await readbackBuffer.mapAsync(GPUMapMode.READ);
      const resultData = readbackBuffer.getMappedRange();
      const resultView = new DataView(resultData);

      const results: LODResult[] = [];
      for (let i = 0; i < tileCount; i++) {
        const offset = i * TILE_OUTPUT_SIZE;
        results.push({
          key: tiles[i].key,
          targetLOD: resultView.getUint32(offset, true),
          shouldRefine: resultView.getUint32(offset + 4, true) === 1,
          shouldSimplify: resultView.getUint32(offset + 8, true) === 1,
          isVisible: resultView.getUint32(offset + 12, true) === 1
        });
      }

      readbackBuffer.unmap();
      inputBuffer.destroy();
      outputBuffer.destroy();
      readbackBuffer.destroy();
      cameraBuffer.destroy();

      resolve(results);
    }) as unknown as LODResult[];
  }
}
