// POST /preview: stores the daily dashboard snapshot (admin token required).
//
// The snapshot workflow sends the PNG here instead of writing to Storage
// itself, so CI only holds ADMIN_TOKEN and never the service-role key.
// Keeps previews/latest.png plus one dated copy per UTC day, newest 30.

import { requireAdmin } from "../_shared/auth.ts";
import { HttpError, json } from "../_shared/http.ts";
import { PNG_SIGNATURE } from "../_shared/raster.ts";

export const MAX_BYTES = 2 * 1024 * 1024;
export const KEEP_DATED = 30;
const DATED = /^\d{4}-\d{2}-\d{2}\.png$/;

export interface PreviewStore {
  put(name: string, bytes: Uint8Array): Promise<void>;
  list(): Promise<string[]>;
  remove(names: string[]): Promise<void>;
}

/** Width and height from the IHDR chunk, after checking the PNG signature. */
export function pngSize(b: Uint8Array): { width: number; height: number } {
  if (b.length < 33 || !PNG_SIGNATURE.every((v, i) => b[i] === v)) {
    throw new HttpError(400, "invalid", "body must be a PNG image");
  }
  const ihdr = new TextDecoder().decode(b.subarray(12, 16));
  if (ihdr !== "IHDR") throw new HttpError(400, "invalid", "PNG has no IHDR chunk");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

export function createSnapshotHandler(store: PreviewStore, now: () => Date = () => new Date()) {
  return async (req: Request): Promise<Response> => {
    requireAdmin(req);
    if ((req.headers.get("content-type") ?? "") !== "image/png") {
      throw new HttpError(415, "unsupported", "content-type must be image/png");
    }
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (declared > MAX_BYTES) throw new HttpError(413, "too_large", "snapshot exceeds 2 MB");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new HttpError(413, "too_large", "snapshot exceeds 2 MB");
    const { width, height } = pngSize(bytes);
    if (width < 600 || width > 2400 || height < 375 || height > 1500) {
      throw new HttpError(400, "invalid", `unexpected snapshot size ${width}x${height}`);
    }

    const dated = `${now().toISOString().slice(0, 10)}.png`;
    await store.put(dated, bytes);
    await store.put("latest.png", bytes);

    const old = (await store.list()).filter((n) => DATED.test(n)).sort().reverse().slice(KEEP_DATED);
    if (old.length) await store.remove(old);
    return json({ stored: ["latest.png", dated], bytes: bytes.length, width, height, removed: old }, { status: 201 });
  };
}
