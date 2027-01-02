import { assert, assertEquals, assertRejects } from "@std/assert";
import { HttpError } from "../_shared/http.ts";
import { PNG_SIGNATURE } from "../_shared/raster.ts";
import { CACHE_MS, createEmbedHandler, type LastGoodStore, parseRequest } from "./render.ts";

Deno.env.set("PUBLIC_DEVICE_ALIASES", "pi-01");

const METRICS = {
  generated_at: "2026-12-05T04:50:00Z",
  device: { alias: "pi-01", is_synthetic: false, last_seen_at: "2026-12-05T04:46:00Z" },
  geofence_status: {
    radius_m: 5000,
    sources: [
      { source: "ip:maxmind-geolite2", distance_km: 1.1, inside: true, classification: "ambiguous", accuracy_radius_m: 5000 },
      { source: "ip:ip2location-lite", distance_km: 1.5, inside: true, classification: "unknown", accuracy_radius_m: null },
    ],
  },
  error_by_source: [{ source: "ip:maxmind-geolite2", median_m: 1100, p95_m: 1500, completeness: 1 }],
  storage: { used_ratio: 0.04, high_water: 0.8, low_water: 0.7 },
};

const URL_PNG = "http://localhost/embed-image/usage.png";
const URL_GIF = "http://localhost/embed-image/usage.gif";

function setup(opts: { fail?: boolean; store?: LastGoodStore } = {}) {
  let calls = 0;
  let clock = Date.parse("2026-12-05T04:50:00Z");
  const state = { fail: opts.fail ?? false };
  const handle = createEmbedHandler({
    loadMetrics: () => {
      calls++;
      return state.fail ? Promise.reject(new Error("db down")) : Promise.resolve(METRICS);
    },
    store: opts.store,
    now: () => clock,
  });
  return {
    handle,
    state,
    calls: () => calls,
    advance: (ms: number) => (clock += ms),
  };
}

function memoryStore(): LastGoodStore & { data: Map<string, Uint8Array> } {
  const data = new Map<string, Uint8Array>();
  return {
    data,
    get: (n) => Promise.resolve(data.get(n) ?? null),
    put: (n, b) => {
      data.set(n, b);
      return Promise.resolve();
    },
  };
}

Deno.test("PNG response: valid image, content type and public cache headers", async () => {
  const { handle } = setup();
  const res = await handle(new Request(URL_PNG));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("content-type"), "image/png");
  assertEquals(res.headers.get("cache-control"), "public, max-age=60");
  assertEquals(res.headers.get("x-embed-source"), "live");
  assertEquals(res.headers.get("x-embed-size"), "600x375");
  assertEquals(res.headers.get("set-cookie"), null);
  const body = new Uint8Array(await res.arrayBuffer());
  assertEquals(body.subarray(0, 8), PNG_SIGNATURE);
});

Deno.test("GIF response is an animated GIF89a", async () => {
  const { handle } = setup();
  const res = await handle(new Request(`${URL_GIF}?theme=dark&w=400`));
  assertEquals(res.headers.get("content-type"), "image/gif");
  assertEquals(res.headers.get("x-embed-size"), "400x250");
  const body = new Uint8Array(await res.arrayBuffer());
  assertEquals(new TextDecoder().decode(body.subarray(0, 6)), "GIF89a");
  assert(new TextDecoder().decode(body).includes("NETSCAPE2.0"));
});

Deno.test("parameters outside the allow-lists are rejected", () => {
  for (const q of ["?theme=pink", "?w=300", "?w=1200", "?w=abc", "?utm_source=mail", "?device=someone"]) {
    let err: unknown;
    try {
      parseRequest(new URL(URL_PNG + q));
    } catch (e) {
      err = e;
    }
    assert(err instanceof HttpError, `expected rejection for ${q}`);
    assert([400, 404].includes(err.status));
  }
  assertEquals(parseRequest(new URL(URL_PNG + "?v=2&w=800")).width, 800);
  let notFound: unknown;
  try {
    parseRequest(new URL("http://localhost/embed-image/other.png"));
  } catch (e) {
    notFound = e;
  }
  assertEquals((notFound as HttpError).status, 404);
});

Deno.test("a second request within 60 s does not query the database", async () => {
  const t = setup();
  await t.handle(new Request(URL_PNG));
  const again = await t.handle(new Request(URL_PNG));
  assertEquals(again.headers.get("x-embed-source"), "cache");
  assertEquals(t.calls(), 1);
  t.advance(CACHE_MS + 1);
  await t.handle(new Request(URL_PNG));
  assertEquals(t.calls(), 2);
});

Deno.test("database failure: last good image, then the unavailable image; never an error", async () => {
  const t = setup();
  const good = new Uint8Array(await (await t.handle(new Request(URL_PNG))).arrayBuffer());
  t.state.fail = true;
  t.advance(CACHE_MS + 1);
  const res = await t.handle(new Request(URL_PNG));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("x-embed-source"), "last-good");
  assertEquals(new Uint8Array(await res.arrayBuffer()), good);

  const cold = setup({ fail: true });
  const none = await cold.handle(new Request(`${URL_PNG}?w=500`));
  assertEquals(none.status, 200);
  assertEquals(none.headers.get("x-embed-source"), "unavailable");
  assertEquals(new Uint8Array(await none.arrayBuffer()).subarray(0, 8), PNG_SIGNATURE);
});

Deno.test("last good image survives a cold start through the store", async () => {
  const store = memoryStore();
  const warm = setup({ store });
  await warm.handle(new Request(URL_PNG));
  assertEquals([...store.data.keys()], ["pi-01-light-600.png"]);

  const cold = setup({ fail: true, store });
  const res = await cold.handle(new Request(URL_PNG));
  assertEquals(res.headers.get("x-embed-source"), "last-good");
});

Deno.test("HEAD returns headers without a body", async () => {
  const { handle } = setup();
  const res = await handle(new Request(URL_PNG, { method: "HEAD" }));
  assertEquals(res.headers.get("content-type"), "image/png");
  assertEquals(await res.text(), "");
});

Deno.test("an unknown device is not served", async () => {
  const { handle } = setup();
  await assertRejects(() => handle(new Request(`${URL_PNG}?device=other`)), HttpError);
});
