export class WebGPUContext {
  private device: GPUDevice | null = null;
  private adapter: GPUAdapter | null = null;
  private context: GPUCanvasContext | null = null;
  private format: GPUTextureFormat = 'bgra8unorm';
  private canvas: HTMLCanvasElement | null = null;
  private adapterLimits: GPUSupportedLimits | null = null;

  async init(canvas: HTMLCanvasElement): Promise<void> {
    this.canvas = canvas;
    
    if (!navigator.gpu) {
      throw new Error('WebGPU is not supported in this browser');
    }

    this.adapter = await navigator.gpu.requestAdapter({
      powerPreference: 'high-performance'
    });
    
    if (!this.adapter) {
      throw new Error('Failed to get GPU adapter');
    }

    this.adapterLimits = this.adapter.limits;

    const maxWorkgroupSizeX = Math.min(
      this.adapterLimits.maxComputeWorkgroupSizeX || 128,
      128
    );

    this.device = await this.adapter.requestDevice({
      requiredFeatures: [],
      requiredLimits: {
        maxComputeWorkgroupStorageSize: Math.min(32768, this.adapterLimits.maxComputeWorkgroupStorageSize || 32768),
        maxComputeWorkgroupsPerDimension: Math.min(65535, this.adapterLimits.maxComputeWorkgroupsPerDimension || 65535),
        maxComputeWorkgroupSizeX: maxWorkgroupSizeX,
        maxComputeWorkgroupSizeY: Math.min(128, this.adapterLimits.maxComputeWorkgroupSizeY || 128),
        maxComputeWorkgroupSizeZ: Math.min(64, this.adapterLimits.maxComputeWorkgroupSizeZ || 64)
      }
    });

    this.context = canvas.getContext('webgpu')!;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    
    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: 'premultiplied'
    });
  }

  getDevice(): GPUDevice {
    if (!this.device) throw new Error('WebGPU not initialized');
    return this.device;
  }

  getContext(): GPUCanvasContext {
    if (!this.context) throw new Error('WebGPU not initialized');
    return this.context;
  }

  getFormat(): GPUTextureFormat {
    return this.format;
  }

  getCanvas(): HTMLCanvasElement {
    if (!this.canvas) throw new Error('WebGPU not initialized');
    return this.canvas;
  }

  createBuffer(size: number, usage: GPUBufferUsageFlags, data?: ArrayBuffer): GPUBuffer {
    const device = this.getDevice();
    const buffer = device.createBuffer({
      size,
      usage,
      mappedAtCreation: !!data
    });

    if (data) {
      new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data));
      buffer.unmap();
    }

    return buffer;
  }

  createVertexBuffer(data: Float32Array): GPUBuffer {
    return this.createBuffer(
      data.byteLength,
      GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      data.buffer
    );
  }

  createIndexBuffer(data: Uint32Array): GPUBuffer {
    return this.createBuffer(
      data.byteLength,
      GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      data.buffer
    );
  }

  createUniformBuffer(size: number): GPUBuffer {
    return this.createBuffer(
      size,
      GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    );
  }

  createComputeBuffer(size: number, usage: GPUBufferUsageFlags): GPUBuffer {
    return this.createBuffer(size, usage);
  }

  getCurrentTexture(): GPUTexture {
    return this.getContext().getCurrentTexture();
  }

  getLimits(): GPUSupportedLimits {
    if (!this.adapterLimits) {
      throw new Error('WebGPU not initialized');
    }
    return this.adapterLimits;
  }

  getMaxWorkgroupSizeX(): number {
    return Math.min(
      this.adapterLimits?.maxComputeWorkgroupSizeX || 64,
      128
    );
  }

  destroy(): void {
    this.device?.destroy();
    this.device = null;
    this.adapter = null;
    this.context = null;
  }
}

export const gpuContext = new WebGPUContext();
