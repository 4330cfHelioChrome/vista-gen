export interface Png {
  width: number;
  height: number;
  /** Bits per sample and samples per pixel. */
  depth: number;
  channels: number;
  /** Bytes per row; samples under 8 bits stay packed. */
  stride: number;
  data: Uint8Array;
}

/**
 * Minimal PNG reader (non-interlaced, up to 8 bits). Canvas decoding may change colors
 * (color management, privacy noise), but here colors are heights, so they must be exact.
 * The inflate step uses the built-in DecompressionStream; works in pages, workers and Node.
 */
export async function decodePng(bytes: Uint8Array): Promise<Png> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 33 || dv.getUint32(0) !== 0x89504e47) throw new Error('not a PNG');
  let width = 0, height = 0, depth = 0, channels = 0;
  const parts: Uint8Array[] = [];
  for (let p = 8; p + 12 <= bytes.length;) {
    const len = dv.getUint32(p), type = dv.getUint32(p + 4), d = p + 8;
    if (type === 0x49484452) { // IHDR
      width = dv.getUint32(d); height = dv.getUint32(d + 4); depth = bytes[d + 8];
      channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[bytes[d + 9]] ?? 0;
      if (depth > 8 || !channels || bytes[d + 12]) throw new Error('unsupported PNG');
    } else if (type === 0x49444154) parts.push(bytes.subarray(d, d + len)); // IDAT
    p = d + len + 4;
  }
  const inflated = new Blob(parts as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(inflated).arrayBuffer());
  const stride = Math.ceil((width * channels * depth) / 8), bpp = Math.max(1, (channels * depth) >> 3);
  if (raw.length < (stride + 1) * height) throw new Error('truncated PNG');
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], s = y * (stride + 1) + 1, o = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? data[o + i - bpp] : 0, b = y ? data[o + i - stride] : 0;
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const c = i >= bpp && y ? data[o + i - stride - bpp] : 0;
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      data[o + i] = raw[s + i] + pred;
    }
  }
  return { width, height, depth, channels, stride, data };
}
