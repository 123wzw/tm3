import { HGTData, HGTHeader } from '../types';

export const HGT_MAGIC = 0x48475400;
export const HGT_VERSION = 1;

export class HGTParser {
  static parse(buffer: Buffer): HGTData {
    let offset = 0;

    const magic = buffer.readUInt32BE(offset);
    offset += 4;

    if (magic !== HGT_MAGIC) {
      return this.parseLegacyHGT(buffer);
    }

    const version = buffer.readUInt8(offset);
    offset += 1;

    const width = buffer.readUInt16BE(offset);
    offset += 2;

    const height = buffer.readUInt16BE(offset);
    offset += 2;

    const compression = buffer.readUInt8(offset);
    offset += 1;

    const minHeight = buffer.readFloatBE(offset);
    offset += 4;

    const maxHeight = buffer.readFloatBE(offset);
    offset += 4;

    const header: HGTHeader = {
      version,
      width,
      height,
      compression: compression === 1 ? 'rle' : 'none',
      minHeight,
      maxHeight
    };

    const compressedData = buffer.subarray(offset);
    const heights = header.compression === 'rle'
      ? this.decompressRLE(compressedData, width * height)
      : new Int16Array(compressedData.buffer, compressedData.byteOffset, width * height);

    return { header, heights };
  }

  private static parseLegacyHGT(buffer: Buffer): HGTData {
    const size = buffer.length;
    const side = Math.sqrt(size / 2);
    const width = Math.floor(side);
    const height = Math.floor(side);

    const heights = new Int16Array(buffer.length / 2);

    for (let i = 0; i < heights.length; i++) {
      heights[i] = buffer.readInt16BE(i * 2);
    }

    let minHeight = Infinity;
    let maxHeight = -Infinity;
    for (const h of heights) {
      if (h !== -32768) {
        minHeight = Math.min(minHeight, h);
        maxHeight = Math.max(maxHeight, h);
      }
    }

    return {
      header: {
        version: 0,
        width,
        height,
        compression: 'none',
        minHeight,
        maxHeight
      },
      heights
    };
  }

  static serialize(data: HGTData, useRLE: boolean = false): Buffer {
    const header = data.header;
    const headerSize = 4 + 1 + 2 + 2 + 1 + 4 + 4;

    const heightData = useRLE
      ? this.compressRLE(data.heights)
      : Buffer.from(data.heights.buffer);

    const buffer = Buffer.alloc(headerSize + heightData.length);
    let offset = 0;

    buffer.writeUInt32BE(HGT_MAGIC, offset);
    offset += 4;

    buffer.writeUInt8(HGT_VERSION, offset);
    offset += 1;

    buffer.writeUInt16BE(header.width, offset);
    offset += 2;

    buffer.writeUInt16BE(header.height, offset);
    offset += 2;

    buffer.writeUInt8(useRLE ? 1 : 0, offset);
    offset += 1;

    buffer.writeFloatBE(header.minHeight, offset);
    offset += 4;

    buffer.writeFloatBE(header.maxHeight, offset);
    offset += 4;

    heightData.copy(buffer, offset);

    return buffer;
  }

  static compressRLE(heights: Int16Array): Buffer {
    const result: number[] = [];
    let i = 0;

    while (i < heights.length) {
      const value = heights[i];
      let count = 1;

      while (i + count < heights.length && heights[i + count] === value && count < 65535) {
        count++;
      }

      if (count > 2 || (count === 2 && value === -32768)) {
        result.push(0xFF, 0xFF);
        result.push((count >> 8) & 0xFF, count & 0xFF);
        result.push((value >> 8) & 0xFF, value & 0xFF);
        i += count;
      } else {
        result.push((value >> 8) & 0xFF, value & 0xFF);
        i++;
      }
    }

    return Buffer.from(result);
  }

  static decompressRLE(buffer: Buffer, expectedLength: number): Int16Array {
    const result = new Int16Array(expectedLength);
    let inIdx = 0;
    let outIdx = 0;

    while (inIdx < buffer.length && outIdx < expectedLength) {
      const marker = buffer.readUInt16BE(inIdx);

      if (marker === 0xFFFF) {
        inIdx += 2;
        const count = buffer.readUInt16BE(inIdx);
        inIdx += 2;
        const value = buffer.readInt16BE(inIdx);
        inIdx += 2;

        for (let i = 0; i < count && outIdx < expectedLength; i++) {
          result[outIdx++] = value;
        }
      } else {
        result[outIdx++] = marker;
        inIdx += 2;
      }
    }

    return result;
  }

  static getTileSize(lod: number): number {
    const baseSize = 1201;
    if (lod <= 0) return baseSize;
    return Math.max(2, Math.floor(baseSize / Math.pow(2, lod)));
  }

  static createEmpty(width: number, height: number): HGTData {
    return {
      header: {
        version: HGT_VERSION,
        width,
        height,
        compression: 'none',
        minHeight: 0,
        maxHeight: 0
      },
      heights: new Int16Array(width * height)
    };
  }
}
