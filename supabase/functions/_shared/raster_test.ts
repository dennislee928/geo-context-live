import { assert, assertEquals } from "@std/assert";
import { Canvas, crc32, encodeGif, encodePng, FONT_GLYPHS, lzwEncode, PNG_SIGNATURE, type Rgb, textWidth } from "./raster.ts";

const PALETTE: Rgb[] = [[255, 255, 255], [25, 25, 25], [37, 125, 224], [244, 114, 48]];

function sample(w = 37, h = 23): Canvas {
  const c = new Canvas(w, h, PALETTE);
  c.fillRect(2, 2, 10, 5, 1);
  c.line(0, h - 1, w - 1, 0, 2, 2);
  c.ring(w / 2, h / 2, 8, 3, 1, [3, 2]);
  c.disc(5, h - 5, 3, 2);
  c.text(14, 2, "Ab1", 1);
  return c;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function readChunks(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: { type: string; data: Uint8Array; crcOk: boolean }[] = [];
  for (let o = 8; o < png.length;) {
    const len = view.getUint32(o);
    const type = new TextDecoder().decode(png.subarray(o + 4, o + 8));
    const data = png.subarray(o + 8, o + 8 + len);
    const crc = view.getUint32(o + 8 + len);
    chunks.push({ type, data, crcOk: crc === crc32(png.subarray(o + 4, o + 8 + len)) });
    o += 12 + len;
  }
  return chunks;
}

/** Reference GIF LZW decoder, independent of the encoder. */
function lzwDecode(data: Uint8Array, minCodeSize: number): number[] {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let dict: number[][] = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < clear; i++) dict.push([i]);
    dict.push([], []);
    codeSize = minCodeSize + 1;
  };
  reset();
  const out: number[] = [];
  let bitPos = 0;
  let prev: number[] | null = null;
  const read = () => {
    let code = 0;
    for (let i = 0; i < codeSize; i++, bitPos++) {
      if (data[bitPos >> 3] & (1 << (bitPos & 7))) code |= 1 << i;
    }
    return code;
  };
  for (;;) {
    const code = read();
    if (code === clear) {
      reset();
      prev = null;
      continue;
    }
    if (code === eoi) break;
    let entry: number[];
    if (code < dict.length) entry = dict[code];
    else if (code === dict.length && prev) entry = [...prev, prev[0]];
    else throw new Error(`bad code ${code}`);
    out.push(...entry);
    if (prev && dict.length < 4096) dict.push([...prev, entry[0]]);
    if (dict.length === 1 << codeSize && codeSize < 12) codeSize++;
    prev = entry;
  }
  return out;
}

Deno.test("PNG: signature, valid chunk CRCs and the exact pixels", async () => {
  const c = sample();
  const png = await encodePng(c);
  assertEquals(png.subarray(0, 8), PNG_SIGNATURE);
  const chunks = readChunks(png);
  assertEquals(chunks.map((k) => k.type), ["IHDR", "PLTE", "IDAT", "IEND"]);
  assert(chunks.every((k) => k.crcOk), "every chunk CRC must verify");
  const ihdr = new DataView(chunks[0].data.buffer, chunks[0].data.byteOffset, 13);
  assertEquals([ihdr.getUint32(0), ihdr.getUint32(4), chunks[0].data[8], chunks[0].data[9]], [c.width, c.height, 8, 3]);
  assertEquals(chunks[1].data.length, PALETTE.length * 3);

  const raw = await inflate(chunks[2].data);
  assertEquals(raw.length, (c.width + 1) * c.height);
  for (let y = 0; y < c.height; y++) {
    assertEquals(raw[y * (c.width + 1)], 0, "filter type 0");
    assertEquals(raw.subarray(y * (c.width + 1) + 1, (y + 1) * (c.width + 1)), c.pixels.subarray(y * c.width, (y + 1) * c.width));
  }
});

Deno.test("LZW round-trips, including past the 4096-code dictionary reset", () => {
  const cases: [Uint8Array, number][] = [
    [new Uint8Array([0]), 2],
    [new Uint8Array([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]), 2],
    [sample().pixels, 2],
  ];
  // High-entropy data forces the dictionary to fill up and reset.
  const noisy = new Uint8Array(60_000);
  let s = 12345;
  for (let i = 0; i < noisy.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    noisy[i] = (s >> 16) & 15;
  }
  cases.push([noisy, 4]);
  for (const [data, min] of cases) {
    assertEquals(lzwDecode(lzwEncode(data, min), min), [...data]);
  }
});

Deno.test("GIF: header, loop extension, frames decode to the canvas pixels, trailer", () => {
  const a = sample();
  const b = sample();
  b.fillRect(0, 0, 5, 5, 3);
  const gif = encodeGif([{ canvas: a, delayCs: 12 }, { canvas: b, delayCs: 300 }]);
  assertEquals(new TextDecoder().decode(gif.subarray(0, 6)), "GIF89a");
  assertEquals(gif[6] | (gif[7] << 8), a.width);
  assertEquals(gif[8] | (gif[9] << 8), a.height);
  assertEquals(gif[gif.length - 1], 0x3b);
  assert(new TextDecoder().decode(gif).includes("NETSCAPE2.0"));

  // Walk the blocks and decode each frame.
  const tableSize = 1 << ((gif[10] & 7) + 1);
  let o = 13 + tableSize * 3 + 19; // header + GCT + NETSCAPE block
  const frames: number[][] = [];
  const delays: number[] = [];
  while (gif[o] !== 0x3b) {
    assertEquals([gif[o], gif[o + 1]], [0x21, 0xf9]);
    delays.push(gif[o + 4] | (gif[o + 5] << 8));
    o += 8;
    assertEquals(gif[o], 0x2c);
    o += 10;
    const min = gif[o++];
    const data: number[] = [];
    while (gif[o] !== 0) {
      data.push(...gif.subarray(o + 1, o + 1 + gif[o]));
      o += gif[o] + 1;
    }
    o++;
    frames.push(lzwDecode(new Uint8Array(data), min));
  }
  assertEquals(delays, [12, 300]);
  assertEquals(frames, [[...a.pixels], [...b.pixels]]);
});

Deno.test("font covers printable ASCII and text width is predictable", () => {
  assertEquals(FONT_GLYPHS, 0x7e - 0x20 + 1);
  const c = new Canvas(200, 20, PALETTE);
  for (let code = 0x21; code <= 0x7e; code++) {
    c.pixels.fill(0);
    c.text(0, 0, String.fromCharCode(code), 1);
    assert(c.pixels.some((p) => p === 1), `glyph ${String.fromCharCode(code)} is blank`);
  }
  assertEquals(textWidth("abc", 2), 34);
  assertEquals(c.text(0, 0, "abc", 1, 2), 36);
});

Deno.test("drawing is clipped to the canvas", () => {
  const c = new Canvas(10, 10, PALETTE);
  c.fillRect(-5, -5, 30, 30, 1);
  c.disc(50, 50, 10, 2);
  c.line(-20, 5, 40, 5, 3, 3);
  assertEquals(c.pixels.length, 100);
});
