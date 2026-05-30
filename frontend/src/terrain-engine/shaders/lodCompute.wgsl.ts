export const lodComputeShader = /* wgsl */ `
struct TileInput {
  bounds: vec4<f32>,
  center: vec3<f32>,
  currentLOD: u32,
}

struct TileOutput {
  targetLOD: u32,
  shouldRefine: u32,
  shouldSimplify: u32,
}

struct CameraUniform {
  viewProj: mat4x4<f32>,
  position: vec3<f32>,
  fov: f32,
  screenHeight: u32,
}

@group(0) @binding(0) var<storage, read> inputTiles: array<TileInput>;
@group(0) @binding(1) var<storage, read_write> outputTiles: array<TileOutput>;
@group(0) @binding(2) var<uniform> camera: CameraUniform;

const MAX_LOD: u32 = 16u;
const MIN_SCREEN_ERROR: f32 = 2.0;
const TILE_SIZE: f32 = 256.0;

fn calculateScreenSpaceError(
  tileCenter: vec3<f32>,
  tileBounds: vec4<f32>,
  lod: u32
) -> f32 {
  let toTile = tileCenter - camera.position;
  let distance = length(toTile);
  
  if (distance < 1.0) {
    return 1000.0;
  }
  
  let tileWorldSize = (tileBounds.y - tileBounds.x) / f32(pow(2.0, f32(lod)));
  let heightError = tileWorldSize * 0.5;
  
  let halfFov = camera.fov * 0.5;
  let screenHeight = f32(camera.screenHeight);
  let projectedError = (heightError * screenHeight) / (distance * tan(halfFov));
  
  return projectedError;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) global_id: vec3<u32>) {
  let tileIndex = global_id.x;
  
  if (tileIndex >= arrayLength(&inputTiles)) {
    return;
  }
  
  let input = inputTiles[tileIndex];
  var output: TileOutput;
  
  let screenError = calculateScreenSpaceError(
    input.center,
    input.bounds,
    input.currentLOD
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

export const terrainVertexShader = /* wgsl */ `
struct Uniforms {
  viewProj: mat4x4<f32>,
  modelMatrix: mat4x4<f32>,
  heightScale: f32,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) worldPos: vec3<f32>,
  @location(2) uv: vec2<f32>,
}

@vertex
fn main(
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>
) -> VertexOutput {
  var output: VertexOutput;
  
  let scaledPos = vec3<f32>(
    position.x,
    position.y * uniforms.heightScale,
    position.z
  );
  
  let worldPos = uniforms.modelMatrix * vec4<f32>(scaledPos, 1.0);
  output.worldPos = worldPos.xyz;
  output.position = uniforms.viewProj * worldPos;
  output.normal = normalize((uniforms.modelMatrix * vec4<f32>(normal, 0.0)).xyz);
  output.uv = uv;
  
  return output;
}
`;

export const terrainFragmentShader = /* wgsl */ `
@fragment
fn main(
  @location(0) normal: vec3<f32>,
  @location(1) worldPos: vec3<f32>,
  @location(2) uv: vec2<f32>
) -> @location(0) vec4<f32> {
  let lightDir = normalize(vec3<f32>(1.0, 1.0, 0.5));
  let ambient = 0.3;
  let diffuse = max(dot(normal, lightDir), 0.0);
  let lighting = ambient + diffuse * 0.7;
  
  let height = worldPos.y;
  var color = vec3<f32>(0.0);
  
  if (height < 0.0) {
    color = vec3<f32>(0.2, 0.3, 0.5);
  } else if (height < 500.0) {
    color = mix(vec3<f32>(0.2, 0.5, 0.2), vec3<f32>(0.4, 0.45, 0.3), height / 500.0);
  } else if (height < 2000.0) {
    color = mix(vec3<f32>(0.4, 0.45, 0.3), vec3<f32>(0.5, 0.45, 0.4), (height - 500.0) / 1500.0);
  } else {
    color = mix(vec3<f32>(0.5, 0.45, 0.4), vec3<f32>(0.9, 0.9, 0.95), min((height - 2000.0) / 2000.0, 1.0));
  }
  
  return vec4<f32>(color * lighting, 1.0);
}
`;
