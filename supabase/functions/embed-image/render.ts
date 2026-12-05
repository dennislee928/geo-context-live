// Request handling for embed-image, with its dependencies injected for tests.
//
// Privacy: every recipient uses the same URL, so a request cannot be tied to a
// person; nothing about the request (IP, user agent, count) is logged or
// stored, and no cookie is set. The image only shows data the public API
// already returns.

import { aspectHeight, drawDashboard, drawUnavailable, type Theme, toEmbedData } from "../_shared/dashboard-image.ts";
import { HttpError, intParam, publicDevice } from "../_shared/http.ts";
import { encodeGif, encodePng } from "../_shared/raster.ts";

export const CACHE_MS = 60_000;
export const PERSIST_EVERY_MS = 10 * 60_000;
const GIF_FRAMES = 8;

export type Kind = "png" | "gif";

export interface LastGoodStore {
  get(name: string): Promise<Uint8Array | null>;
  put(name: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

export interface EmbedDeps {
  /** Returns the fn_spatial_metrics document for the device. */
  loadMetrics(device: string): Promise<unknown>;
  store?: LastGoodStore;
  now?: () => number;
}

interface Entry {
  bytes: Uint8Array;
  at: number;
}

const CONTENT_TYPE: Record<Kind, string> = { png: "image/png", gif: "image/gif" };

export function render(metrics: unknown, kind: Kind, theme: Theme, width: number, now: number): Promise<Uint8Array> {
  const data = toEmbedData(metrics);
  if (kind === "png") return encodePng(drawDashboard(data, { theme, width, now }));
  // The uncertainty circles and the storage bar grow, then hold for 3 s.
  // Outlook desktop shows only the first frame, so it is drawn complete.
  const frames = Array.from({ length: GIF_FRAMES }, (_, i) => {
    const t = i === 0 ? 1 : 1 - (1 - i / (GIF_FRAMES - 1)) ** 3;
    return { canvas: drawDashboard(data, { theme, width, now, progress: t }), delayCs: i === 0 ? 150 : i === GIF_FRAMES - 1 ? 300 : 12 };
  });
  return Promise.resolve(encodeGif(frames));
}

export function parseRequest(url: URL): { kind: Kind; theme: Theme; width: number; device: string } {
  const m = url.pathname.match(/\/usage\.(png|gif)$/);
  if (!m) throw new HttpError(404, "not_found", "use /embed-image/usage.png or /embed-image/usage.gif");
  const theme = url.searchParams.get("theme") || "light";
  if (theme !== "light" && theme !== "dark") throw new HttpError(400, "invalid", "theme must be light or dark");
  const width = intParam(url, "w", { default: 600, min: 400, max: 900 });
  for (const key of url.searchParams.keys()) {
    // `v` is a free cache-busting parameter; anything else is rejected so that
    // URLs stay identical for every recipient and cacheable.
    if (!["theme", "w", "v", "device"].includes(key)) throw new HttpError(400, "invalid", `unknown parameter: ${key}`);
  }
  return { kind: m[1] as Kind, theme, width, device: publicDevice(url) };
}

export function createEmbedHandler(deps: EmbedDeps) {
  const now = deps.now ?? Date.now;
  const fresh = new Map<string, Entry>();
  const lastGood = new Map<string, Entry>();
  const persistedAt = new Map<string, number>();

  return async (req: Request): Promise<Response> => {
    const { kind, theme, width, device } = parseRequest(new URL(req.url));
    const key = `${device}-${theme}-${width}.${kind}`;
    const t = now();
    let bytes: Uint8Array;
    let source: "live" | "cache" | "last-good" | "unavailable";

    const cached = fresh.get(key);
    if (cached && t - cached.at < CACHE_MS) {
      bytes = cached.bytes;
      source = "cache";
    } else {
      try {
        bytes = await render(await deps.loadMetrics(device), kind, theme, width, t);
        source = "live";
        fresh.set(key, { bytes, at: t });
        lastGood.set(key, { bytes, at: t });
        if (deps.store && t - (persistedAt.get(key) ?? 0) >= PERSIST_EVERY_MS) {
          persistedAt.set(key, t);
          await deps.store.put(key, bytes, CONTENT_TYPE[kind]).catch((e) =>
            console.error("embed-image: saving last-good image failed:", e instanceof Error ? e.message : String(e))
          );
        }
      } catch (e) {
        console.error("embed-image: live data unavailable:", e instanceof Error ? e.message : String(e));
        const mem = lastGood.get(key)?.bytes;
        const stored = mem ? null : await deps.store?.get(key).catch(() => null);
        if (mem ?? stored) {
          bytes = (mem ?? stored)!;
          source = "last-good";
        } else {
          const canvas = drawUnavailable({ theme, width });
          bytes = kind === "png" ? await encodePng(canvas) : encodeGif([{ canvas, delayCs: 100 }]);
          source = "unavailable";
        }
      }
    }

    return new Response(req.method === "HEAD" ? null : (bytes as Uint8Array<ArrayBuffer>), {
      status: 200,
      headers: {
        "Content-Type": CONTENT_TYPE[kind],
        "Content-Length": String(bytes.length),
        "Cache-Control": "public, max-age=60",
        "X-Content-Type-Options": "nosniff",
        "X-Embed-Source": source,
        "X-Embed-Size": `${width}x${aspectHeight(width)}`,
      },
    });
  };
}
