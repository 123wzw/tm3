import draco3d from 'draco3d';
import { TileData, CompressedTile } from '../types';

let encoderModule: any = null;
let decoderModule: any = null;

async function initDraco(): Promise<void> {
  if (!encoderModule) {
    const encoder = await draco3d.createEncoderModule({});
    encoderModule = encoder;
  }
  if (!decoderModule) {
    const decoder = await draco3d.createDecoderModule({});
    decoderModule = decoder;
  }
}

export async function compressTileMesh(tile: TileData): Promise<CompressedTile> {
  await initDraco();

  const encoder = new encoderModule.Encoder();
  const builder = new encoderModule.MeshBuilder();
  const mesh = new encoderModule.Mesh();

  const numFaces = tile.indices.length / 3;
  mesh.SetNumFaces(numFaces);

  const numVertices = tile.vertices.length / 3;
  const dracoPositions = new encoderModule.DracoFloat32Array();
  dracoPositions.SetValues(tile.vertices);
  builder.AddFloatAttributeToMesh(
    mesh,
    encoderModule.POSITION,
    numVertices,
    3,
    dracoPositions
  );

  const dracoNormals = new encoderModule.DracoFloat32Array();
  dracoNormals.SetValues(tile.normals);
  builder.AddFloatAttributeToMesh(
    mesh,
    encoderModule.NORMAL,
    numVertices,
    3,
    dracoNormals
  );

  const indices = new encoderModule.DracoInt32Array();
  for (let i = 0; i < tile.indices.length; i++) {
    indices.SetValue(i, tile.indices[i]);
  }
  builder.SetFaces(mesh, tile.indices.length / 3, indices);

  encoder.SetAttributeQuantization(encoderModule.POSITION, 14);
  encoder.SetAttributeQuantization(encoderModule.NORMAL, 10);
  encoder.SetSpeedOptions(5, 5);

  const encodedBuffer = new encoderModule.DracoInt8Array();
  const encodedSize = encoder.EncodeMeshToDracoBuffer(mesh, encodedBuffer);

  const compressedData = Buffer.alloc(encodedSize);
  for (let i = 0; i < encodedSize; i++) {
    compressedData[i] = encodedBuffer.GetValue(i);
  }

  encoderModule.destroy(encoder);
  encoderModule.destroy(builder);
  encoderModule.destroy(mesh);
  encoderModule.destroy(encodedBuffer);
  encoderModule.destroy(dracoPositions);
  encoderModule.destroy(dracoNormals);
  encoderModule.destroy(indices);

  return {
    key: tile.key,
    data: compressedData,
    format: 'draco',
    bounds: tile.bounds,
    vertexCount: numVertices,
    indexCount: tile.indices.length
  };
}

export async function decompressTileMesh(compressed: CompressedTile): Promise<TileData> {
  await initDraco();

  const decoder = new decoderModule.Decoder();
  const buffer = new decoderModule.DecoderBuffer();

  const dracoBuffer = new decoderModule.DracoInt8Array(compressed.data.length);
  for (let i = 0; i < compressed.data.length; i++) {
    dracoBuffer.SetValue(i, compressed.data[i]);
  }

  buffer.Init(dracoBuffer, compressed.data.length);

  const geometryType = decoder.GetEncodedGeometryType(buffer);
  const mesh = new decoderModule.Mesh();

  const status = decoder.DecodeBufferToMesh(buffer, mesh);
  if (!status.ok() || mesh.ptr === 0) {
    throw new Error(`Draco decode failed: ${status.error_msg()}`);
  }

  const numVertices = mesh.num_points();
  const numFaces = mesh.num_faces();

  const positions = new Float32Array(numVertices * 3);
  const positionAttr = decoder.GetAttribute(mesh, decoderModule.POSITION);
  const positionData = new decoderModule.DracoFloat32Array();
  decoder.GetAttributeFloatForAllPoints(mesh, positionAttr, positionData);
  for (let i = 0; i < numVertices * 3; i++) {
    positions[i] = positionData.GetValue(i);
  }

  const normals = new Float32Array(numVertices * 3);
  const normalAttr = decoder.GetAttribute(mesh, decoderModule.NORMAL);
  if (normalAttr) {
    const normalData = new decoderModule.DracoFloat32Array();
    decoder.GetAttributeFloatForAllPoints(mesh, normalAttr, normalData);
    for (let i = 0; i < numVertices * 3; i++) {
      normals[i] = normalData.GetValue(i);
    }
    decoderModule.destroy(normalData);
  }

  const indices = new Uint32Array(numFaces * 3);
  const faceIndices = new decoderModule.DracoInt32Array();
  for (let i = 0; i < numFaces; i++) {
    decoder.GetFaceFromMesh(mesh, i, faceIndices);
    indices[i * 3] = faceIndices.GetValue(0);
    indices[i * 3 + 1] = faceIndices.GetValue(1);
    indices[i * 3 + 2] = faceIndices.GetValue(2);
  }

  decoderModule.destroy(decoder);
  decoderModule.destroy(buffer);
  decoderModule.destroy(mesh);
  decoderModule.destroy(dracoBuffer);
  decoderModule.destroy(positionData);
  decoderModule.destroy(faceIndices);

  return {
    key: compressed.key,
    vertices: positions,
    normals,
    indices,
    bounds: compressed.bounds
  };
}

interface WorkerTask {
  type: 'compress' | 'decompress';
  data: any;
}

export default async function worker(task: WorkerTask): Promise<any> {
  if (task.type === 'compress') {
    return compressTileMesh(task.data);
  } else if (task.type === 'decompress') {
    return decompressTileMesh(task.data);
  }
  throw new Error(`Unknown task type: ${task.type}`);
}
