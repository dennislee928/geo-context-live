// Zero-dependency raster graphics for the Edge runtime (which has no canvas):
// an indexed-colour canvas with lines, rectangles, circles and a 5x7 bitmap
// font, plus palette PNG and animated GIF encoders.

export type Rgb = readonly [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Indexed-colour canvas: one byte per pixel, an index into `palette`. */
export class Canvas {
  readonly pixels: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
    readonly palette: Rgb[],
    background = 0,
  ) {
    if (palette.length === 0 || palette.length > 256) throw new Error("palette must have 1-256 colours");
    this.pixels = new Uint8Array(width * height).fill(background);
  }

  set(x: number, y: number, c: number): void {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) this.pixels[y * this.width + x] = c;
  }

  get(x: number, y: number): number {
    return this.pixels[y * this.width + x];
  }

  fillRect(x: number, y: number, w: number, h: number, c: number): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) this.pixels.fill(c, yy * this.width + x0, yy * this.width + x1);
  }

  /** Bresenham line, `thickness` pixels wide. */
  line(x0: number, y0: number, x1: number, y1: number, c: number, thickness = 1): void {
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    const half = Math.floor((thickness - 1) / 2);
    for (;;) {
      if (thickness <= 1) this.set(x0, y0, c);
      else this.fillRect(x0 - half, y0 - half, thickness, thickness, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
    }
  }

  /** Filled disc. */
  disc(cx: number, cy: number, r: number, c: number): void {
    const r2 = r * r;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      const dy = y - cy;
      if (dy * dy > r2) continue;
      const half = Math.sqrt(r2 - dy * dy);
      this.fillRect(Math.ceil(cx - half), y, Math.floor(cx + half) - Math.ceil(cx - half) + 1, 1, c);
    }
  }

  /** Circle outline; `dash` = [on, off] arc lengths in pixels for a dashed ring. */
  ring(cx: number, cy: number, r: number, c: number, thickness = 1, dash?: [number, number]): void {
    if (r <= 0) return;
    const steps = Math.max(32, Math.ceil(2 * Math.PI * r * 1.5));
    const period = dash ? dash[0] + dash[1] : 0;
    for (let i = 0; i < steps; i++) {
      const arc = (i / steps) * 2 * Math.PI * r;
      if (dash && arc % period >= dash[0]) continue;
      const a = (i / steps) * 2 * Math.PI;
      for (let t = 0; t < thickness; t++) {
        this.set(cx + Math.cos(a) * (r - t), cy + Math.sin(a) * (r - t), c);
      }
    }
  }

  /** Draws ASCII text with the 5x7 font; returns the width drawn. */
  text(x: number, y: number, s: string, c: number, scale = 1): number {
    let cx = Math.round(x);
    for (const ch of s) {
      const glyph = FONT[ch.charCodeAt(0) - 32] ?? FONT[31]; // unknown -> '?'
      for (let col = 0; col < 5; col++) {
        const bits = glyph[col];
        for (let row = 0; row < 7; row++) {
          if (bits & (1 << row)) this.fillRect(cx + col * scale, y + row * scale, scale, scale, c);
        }
      }
      cx += 6 * scale;
    }
    return cx - Math.round(x);
  }
}

export function textWidth(s: string, scale = 1): number {
  return s.length * 6 * scale - scale;
}

// Classic 5x7 font, ASCII 0x20-0x7E. Five column bytes per glyph; bit 0 is the top row.
const FONT: number[][] = [
  [0x00, 0x00, 0x00, 0x00, 0x00], [0x00, 0x00, 0x5f, 0x00, 0x00], [0x00, 0x07, 0x00, 0x07, 0x00],
  [0x14, 0x7f, 0x14, 0x7f, 0x14], [0x24, 0x2a, 0x7f, 0x2a, 0x12], [0x23, 0x13, 0x08, 0x64, 0x62],
  [0x36, 0x49, 0x55, 0x22, 0x50], [0x00, 0x05, 0x03, 0x00, 0x00], [0x00, 0x1c, 0x22, 0x41, 0x00],
  [0x00, 0x41, 0x22, 0x1c, 0x00], [0x14, 0x08, 0x3e, 0x08, 0x14], [0x08, 0x08, 0x3e, 0x08, 0x08],
  [0x00, 0x50, 0x30, 0x00, 0x00], [0x08, 0x08, 0x08, 0x08, 0x08], [0x00, 0x60, 0x60, 0x00, 0x00],
  [0x20, 0x10, 0x08, 0x04, 0x02], [0x3e, 0x51, 0x49, 0x45, 0x3e], [0x00, 0x42, 0x7f, 0x40, 0x00],
  [0x42, 0x61, 0x51, 0x49, 0x46], [0x21, 0x41, 0x45, 0x4b, 0x31], [0x18, 0x14, 0x12, 0x7f, 0x10],
  [0x27, 0x45, 0x45, 0x45, 0x39], [0x3c, 0x4a, 0x49, 0x49, 0x30], [0x01, 0x71, 0x09, 0x05, 0x03],
  [0x36, 0x49, 0x49, 0x49, 0x36], [0x06, 0x49, 0x49, 0x29, 0x1e], [0x00, 0x36, 0x36, 0x00, 0x00],
  [0x00, 0x56, 0x36, 0x00, 0x00], [0x08, 0x14, 0x22, 0x41, 0x00], [0x14, 0x14, 0x14, 0x14, 0x14],
  [0x00, 0x41, 0x22, 0x14, 0x08], [0x02, 0x01, 0x51, 0x09, 0x06], [0x32, 0x49, 0x79, 0x41, 0x3e],
  [0x7e, 0x11, 0x11, 0x11, 0x7e], [0x7f, 0x49, 0x49, 0x49, 0x36], [0x3e, 0x41, 0x41, 0x41, 0x22],
  [0x7f, 0x41, 0x41, 0x22, 0x1c], [0x7f, 0x49, 0x49, 0x49, 0x41], [0x7f, 0x09, 0x09, 0x09, 0x01],
  [0x3e, 0x41, 0x49, 0x49, 0x7a], [0x7f, 0x08, 0x08, 0x08, 0x7f], [0x00, 0x41, 0x7f, 0x41, 0x00],
  [0x20, 0x40, 0x41, 0x3f, 0x01], [0x7f, 0x08, 0x14, 0x22, 0x41], [0x7f, 0x40, 0x40, 0x40, 0x40],
  [0x7f, 0x02, 0x0c, 0x02, 0x7f], [0x7f, 0x04, 0x08, 0x10, 0x7f], [0x3e, 0x41, 0x41, 0x41, 0x3e],
  [0x7f, 0x09, 0x09, 0x09, 0x06], [0x3e, 0x41, 0x51, 0x21, 0x5e], [0x7f, 0x09, 0x19, 0x29, 0x46],
  [0x46, 0x49, 0x49, 0x49, 0x31], [0x01, 0x01, 0x7f, 0x01, 0x01], [0x3f, 0x40, 0x40, 0x40, 0x3f],
  [0x1f, 0x20, 0x40, 0x20, 0x1f], [0x3f, 0x40, 0x38, 0x40, 0x3f], [0x63, 0x14, 0x08, 0x14, 0x63],
  [0x07, 0x08, 0x70, 0x08, 0x07], [0x61, 0x51, 0x49, 0x45, 0x43], [0x00, 0x7f, 0x41, 0x41, 0x00],
  [0x02, 0x04, 0x08, 0x10, 0x20], [0x00, 0x41, 0x41, 0x7f, 0x00], [0x04, 0x02, 0x01, 0x02, 0x04],
  [0x40, 0x40, 0x40, 0x40, 0x40], [0x00, 0x01, 0x02, 0x04, 0x00], [0x20, 0x54, 0x54, 0x54, 0x78],
  [0x7f, 0x48, 0x44, 0x44, 0x38], [0x38, 0x44, 0x44, 0x44, 0x20], [0x38, 0x44, 0x44, 0x48, 0x7f],
  [0x38, 0x54, 0x54, 0x54, 0x18], [0x08, 0x7e, 0x09, 0x01, 0x02], [0x0c, 0x52, 0x52, 0x52, 0x3e],
  [0x7f, 0x08, 0x04, 0x04, 0x78], [0x00, 0x44, 0x7d, 0x40, 0x00], [0x20, 0x40, 0x44, 0x3d, 0x00],
  [0x7f, 0x10, 0x28, 0x44, 0x00], [0x00, 0x41, 0x7f, 0x40, 0x00], [0x7c, 0x04, 0x18, 0x04, 0x78],
  [0x7c, 0x08, 0x04, 0x04, 0x78], [0x38, 0x44, 0x44, 0x44, 0x38], [0x7c, 0x14, 0x14, 0x14, 0x08],
  [0x08, 0x14, 0x14, 0x18, 0x7c], [0x7c, 0x08, 0x04, 0x04, 0x08], [0x48, 0x54, 0x54, 0x54, 0x20],
  [0x04, 0x3f, 0x44, 0x40, 0x20], [0x3c, 0x40, 0x40, 0x20, 0x7c], [0x1c, 0x20, 0x40, 0x20, 0x1c],
  [0x3c, 0x40, 0x30, 0x40, 0x3c], [0x44, 0x28, 0x10, 0x28, 0x44], [0x0c, 0x50, 0x50, 0x50, 0x3c],
  [0x44, 0x64, 0x54, 0x4c, 0x44], [0x00, 0x08, 0x36, 0x41, 0x00], [0x00, 0x00, 0x7f, 0x00, 0x00],
  [0x00, 0x41, 0x36, 0x08, 0x00], [0x10, 0x08, 0x08, 0x10, 0x08],
];

export const FONT_GLYPHS = FONT.length;

// ---------------------------------------------------------------- PNG

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function zlib(data: Uint8Array): Promise<Uint8Array> {
  // "deflate" in the Compression Streams API is the zlib format PNG requires.
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function u32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeAndData = concat([new TextEncoder().encode(type), data]);
  return concat([u32(data.length), typeAndData, u32(crc32(typeAndData))]);
}

export const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

/** 8-bit palette PNG. */
export async function encodePng(c: Canvas): Promise<Uint8Array> {
  const ihdr = new Uint8Array(13);
  ihdr.set(u32(c.width), 0);
  ihdr.set(u32(c.height), 4);
  ihdr.set([8, 3, 0, 0, 0], 8); // bit depth 8, colour type 3 (palette), deflate, adaptive, no interlace
  const plte = new Uint8Array(c.palette.length * 3);
  c.palette.forEach((rgb, i) => plte.set(rgb, i * 3));
  const raw = new Uint8Array((c.width + 1) * c.height); // filter byte 0 per row
  for (let y = 0; y < c.height; y++) raw.set(c.pixels.subarray(y * c.width, (y + 1) * c.width), y * (c.width + 1) + 1);
  return concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    chunk("IDAT", await zlib(raw)),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

// ---------------------------------------------------------------- GIF

/** Variable-length-code LZW as used by GIF (LSB-first bit packing). */
export function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const out: number[] = [];
  let cur = 0;
  let bits = 0;
  let codeSize = minCodeSize + 1;
  let next = eoi + 1;
  const dict = new Map<number, number>();
  const write = (code: number) => {
    cur |= code << bits;
    bits += codeSize;
    while (bits >= 8) {
      out.push(cur & 0xff);
      cur >>>= 8;
      bits -= 8;
    }
  };

  write(clear);
  if (indices.length === 0) {
    write(eoi);
  } else {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = prefix * 256 + k;
      const found = dict.get(key);
      if (found !== undefined) {
        prefix = found;
        continue;
      }
      write(prefix);
      dict.set(key, next++);
      if (next > 1 << codeSize && codeSize < 12) codeSize++;
      if (next === 4096) {
        write(clear);
        dict.clear();
        codeSize = minCodeSize + 1;
        next = eoi + 1;
      }
      prefix = k;
    }
    write(prefix);
    write(eoi);
  }
  if (bits > 0) out.push(cur & 0xff);
  return new Uint8Array(out);
}

export interface GifFrame {
  canvas: Canvas;
  /** Delay in hundredths of a second. */
  delayCs: number;
}

/** Looping GIF89a; all frames share the first frame's palette. */
export function encodeGif(frames: GifFrame[]): Uint8Array {
  if (frames.length === 0) throw new Error("no frames");
  const { width, height, palette } = frames[0].canvas;
  const bitsNeeded = Math.max(1, Math.ceil(Math.log2(palette.length)));
  const tableSize = 1 << bitsNeeded;
  const minCodeSize = Math.max(2, bitsNeeded);
  const parts: Uint8Array[] = [new TextEncoder().encode("GIF89a")];

  const lsd = new Uint8Array(7);
  lsd[0] = width & 0xff;
  lsd[1] = width >> 8;
  lsd[2] = height & 0xff;
  lsd[3] = height >> 8;
  lsd[4] = 0x80 | ((bitsNeeded - 1) << 4) | (bitsNeeded - 1); // global colour table
  parts.push(lsd);
  const gct = new Uint8Array(tableSize * 3);
  palette.forEach((rgb, i) => gct.set(rgb, i * 3));
  parts.push(gct);
  // Loop forever.
  parts.push(new Uint8Array([0x21, 0xff, 0x0b, ...new TextEncoder().encode("NETSCAPE2.0"), 0x03, 0x01, 0x00, 0x00, 0x00]));

  for (const f of frames) {
    if (f.canvas.width !== width || f.canvas.height !== height) throw new Error("frame size mismatch");
    parts.push(new Uint8Array([0x21, 0xf9, 0x04, 0x00, f.delayCs & 0xff, f.delayCs >> 8, 0x00, 0x00]));
    parts.push(new Uint8Array([0x2c, 0, 0, 0, 0, width & 0xff, width >> 8, height & 0xff, height >> 8, 0x00]));
    parts.push(new Uint8Array([minCodeSize]));
    const data = lzwEncode(f.canvas.pixels, minCodeSize);
    for (let o = 0; o < data.length; o += 255) {
      const block = data.subarray(o, o + 255);
      parts.push(new Uint8Array([block.length]), block);
    }
    parts.push(new Uint8Array([0x00]));
  }
  parts.push(new Uint8Array([0x3b]));
  return concat(parts);
}
