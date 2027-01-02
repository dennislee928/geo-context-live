// End-to-end tests against locally served functions:
//   supabase start && supabase functions serve --env-file supabase/functions/.env
//   deno test --allow-net --allow-env --allow-read integration/functions.itest.ts
// A temporary device (the public RFC 8032 test key) is registered directly in
// the local database and removed afterwards.
import { assert, assertEquals, assertMatch, assertStringIncludes } from "@std/assert";
import postgres from "postgres";
import { canonicalString, fromHex, sha256Hex } from "../_shared/auth.ts";

const BASE = Deno.env.get("FUNCTIONS_URL") ?? "http://127.0.0.1:54321/functions/v1";
const DB_URL = Deno.env.get("LOCAL_DB_URL") ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const ADMIN_TOKEN = Deno.env.get("ADMIN_TOKEN") ??
  (await Deno.readTextFile(new URL("../.env", import.meta.url))).match(/^ADMIN_TOKEN=(.+)$/m)?.[1] ?? "";

const vector = JSON.parse(
  await Deno.readTextFile(new URL("../../../tests/vectors/ed25519-request.json", import.meta.url)),
);
const DEVICE_ID = "33333333-3333-4333-8333-333333333333";
const ALIAS = "pi-itest";

const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });

function signingKey(): Promise<CryptoKey> {
  const pkcs8 = new Uint8Array([
    ...fromHex("302e020100300506032b657004220420"),
    ...fromHex(vector.secret_seed_hex),
  ]);
  return crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
}

function nonce(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function signedPost(
  fn: string,
  body: string,
  opts: { nonce?: string; tamper?: boolean } = {},
): Promise<Response> {
  const ts = String(Math.floor(Date.now() / 1000));
  const n = opts.nonce ?? nonce();
  const canonical = canonicalString("POST", fn, ts, n, await sha256Hex(body));
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", await signingKey(), new TextEncoder().encode(canonical)));
  if (opts.tamper) sig[0] ^= 0xff;
  return fetch(`${BASE}/${fn}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-device-key": vector.public_key_hex,
      "x-timestamp": ts,
      "x-nonce": n,
      "x-signature": btoa(String.fromCharCode(...sig)),
    },
    body,
  });
}

function observation(minutesAgo = 0, extra: Record<string, unknown> = {}) {
  return {
    observed_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    lat: 25.05,
    lon: 121.54,
    source: "ip:maxmind-geolite2",
    accuracy_radius_m: 5000,
    meta: { city: "Taipei", country: "TW" },
    ...extra,
  };
}

async function setup() {
  await sql`delete from devices where id = ${DEVICE_ID}`;
  await sql`insert into devices (id, name, alias, public_key)
            values (${DEVICE_ID}, 'integration test', ${ALIAS}, ${Uint8Array.from(fromHex(vector.public_key_hex))})`;
  await sql`insert into reference_locations (device_id, label, location, consent_note)
            values (${DEVICE_ID}, 'ref', 'SRID=4326;POINT(121.5645 25.0340)', 'test')`;
}

async function teardown() {
  await sql`delete from devices where id = ${DEVICE_ID}`;
  await sql.end();
}

Deno.test({
  name: "Edge Functions end to end",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn(t) {
    await setup();
    try {
      await t.step("ingest-location accepts a signed batch and stores no IP", async () => {
        const body = JSON.stringify({
          observations: [observation(5), observation(0, { source: "ip:ip2location-lite", accuracy_radius_m: null, lat: 25.07, lon: 121.56 })],
          status: { observed_at: new Date().toISOString(), uptime_s: 42, cpu_temp_c: 47.5, load1: 0.2, agent_version: "itest" },
        });
        const res = await signedPost("ingest-location", body);
        assertEquals(res.status, 200, await res.clone().text());
        const out = await res.json();
        assertEquals(out.inserted, 2);
        const rows = await sql`select provider_meta, accuracy_radius_m from location_observations where device_id = ${DEVICE_ID} order by observed_at`;
        assertEquals(rows.length, 2);
        assertEquals(rows[1].accuracy_radius_m, null);
        assert(!JSON.stringify(rows).includes('"ip"'));
        const status = await sql`select uptime_s from device_status where device_id = ${DEVICE_ID}`;
        assertEquals(Number(status[0].uptime_s), 42);
      });

      await t.step("an old agent's ipapi.co estimate is accepted but not published", async () => {
        const body = JSON.stringify({ observations: [observation(2, { source: "ip:ipapi", accuracy_radius_m: null })] });
        assertEquals((await (await signedPost("ingest-location", body)).json()).inserted, 1);
        const published = await sql`select 1 from public_observations where device_alias = ${ALIAS} and location_source = 'ip:ipapi'`;
        assertEquals(published.length, 0);
      });

      await t.step("a replayed nonce is rejected with 409", async () => {
        const body = JSON.stringify({ observations: [observation(10)] });
        const n = nonce();
        assertEquals((await (await signedPost("ingest-location", body, { nonce: n })).json()).inserted, 1);
        const replay = await signedPost("ingest-location", body, { nonce: n });
        assertEquals(replay.status, 409);
        await replay.body?.cancel();
      });

      await t.step("a bad signature is rejected with 401", async () => {
        const res = await signedPost("ingest-location", JSON.stringify({ observations: [observation(15)] }), { tamper: true });
        assertEquals(res.status, 401);
        await res.body?.cancel();
      });

      await t.step("a payload with an IP field is rejected with 400", async () => {
        const res = await signedPost("ingest-location", JSON.stringify({ observations: [observation(20, { ip: "203.0.113.9" })] }));
        assertEquals(res.status, 400);
        await res.body?.cancel();
      });

      await t.step("unsigned requests and wrong methods are rejected", async () => {
        const unsigned = await fetch(`${BASE}/ingest-location`, { method: "POST", body: "{}" });
        assertEquals(unsigned.status, 401);
        await unsigned.body?.cancel();
        const get = await fetch(`${BASE}/ingest-location`);
        assertEquals(get.status, 405);
        await get.body?.cancel();
      });

      await t.step("public-telemetry returns cacheable GeoJSON without the reference", async () => {
        const res = await fetch(`${BASE}/public-telemetry?limit=50`);
        assertEquals(res.status, 200);
        assertStringIncludes(res.headers.get("content-type") ?? "", "application/geo+json");
        assertEquals(res.headers.get("cache-control"), "public, max-age=60");
        const text = await res.text();
        const fc = JSON.parse(text);
        assertEquals(fc.type, "FeatureCollection");
        assertEquals(fc.features.length, 50);
        assert(!text.includes("121.5645"), "reference coordinates must not appear");
      });

      await t.step("public endpoints only serve configured devices", async () => {
        const res = await fetch(`${BASE}/public-telemetry?device=${ALIAS}`);
        assertEquals(res.status, 404);
        await res.body?.cancel();
      });

      await t.step("spatial-metrics validates parameters and returns the document", async () => {
        const bad = await fetch(`${BASE}/spatial-metrics?radius=3000`);
        assertEquals(bad.status, 400);
        await bad.body?.cancel();
        const res = await fetch(`${BASE}/spatial-metrics?window=7d&radius=5000`);
        assertEquals(res.status, 200);
        const m = await res.json();
        assertEquals(m.window, "7d");
        assertEquals(m.geofence_status.radius_m, 5000);
        assert(m.error_by_source.length >= 2);
        assertEquals(res.headers.get("cache-control"), "public, max-age=300");
      });

      // The local API gateway adds "Access-Control-Allow-Origin: *" to every
      // response, so the origin allowlist itself is covered by _shared/http_test.ts.
      await t.step("CORS preflight succeeds", async () => {
        const res = await fetch(`${BASE}/spatial-metrics`, { method: "OPTIONS", headers: { origin: "http://localhost:3000" } });
        assert(res.ok);
        assert(res.headers.get("access-control-allow-origin") !== null);
        await res.body?.cancel();
      });

      await t.step("preview redirects to the public snapshot", async () => {
        const res = await fetch(`${BASE}/preview`, { redirect: "manual" });
        assertEquals(res.status, 302);
        assertMatch(res.headers.get("location") ?? "", /\/storage\/v1\/object\/public\/previews\/latest\.png$/);
        await res.body?.cancel();
        const upload = await fetch(`${BASE}/preview`, {
          method: "POST",
          headers: { "content-type": "image/png" },
          body: new Uint8Array([137, 80, 78, 71]),
        });
        assertEquals(upload.status, 401, "storing a snapshot needs the admin token");
        await upload.body?.cancel();
      });

      await t.step("embed-image serves live PNG and GIF images with public caching", async () => {
        for (const [path, type, magic] of [["usage.png", "image/png", "\x89PNG"], ["usage.gif", "image/gif", "GIF89a"]]) {
          const res = await fetch(`${BASE}/embed-image/${path}?w=400&theme=dark`);
          assertEquals(res.status, 200, path);
          assertEquals(res.headers.get("content-type"), type);
          assertEquals(res.headers.get("cache-control"), "public, max-age=60");
          assertEquals(res.headers.get("access-control-allow-origin"), "*");
          const head = new Uint8Array(await res.arrayBuffer()).subarray(0, magic.length);
          assertEquals(String.fromCharCode(...head), magic);
        }
        const bad = await fetch(`${BASE}/embed-image/usage.png?w=5000`);
        assertEquals(bad.status, 400);
        await bad.body?.cancel();
      });

      await t.step("admin endpoints require the token", async () => {
        for (const fn of ["storage-maintenance", "run-spatial-benchmark", "evaluate-geofence"]) {
          const res = await fetch(`${BASE}/${fn}`, { method: "POST", body: "{}", headers: { authorization: "Bearer wrong" } });
          assertEquals(res.status, 401, fn);
          await res.body?.cancel();
        }
      });

      await t.step("storage-maintenance reports status", async () => {
        const res = await fetch(`${BASE}/storage-maintenance`, {
          method: "POST",
          headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
          body: JSON.stringify({ action: "status" }),
        });
        assertEquals(res.status, 200);
        const s = await res.json();
        assertEquals(s.budget_bytes, 524288000);
        assert(s.used_ratio > 0 && s.used_ratio < 1);
      });

      await t.step("run-spatial-benchmark runs a small benchmark", async () => {
        const res = await fetch(`${BASE}/run-spatial-benchmark`, {
          method: "POST",
          headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
          body: JSON.stringify({ n_points: 2000, radius_m: 5000, repeats: 3 }),
        });
        assertEquals(res.status, 200, await res.clone().text());
        const b = await res.json();
        assert(b.metrics.gist.p50_ms >= 0 && b.metrics.seqscan.p50_ms >= 0);
        const [{ n }] = await sql`select count(*)::int as n from bench_points`;
        assertEquals(n, 0, "scratch table is truncated");
        await sql`delete from experiment_results where params ->> 'n_points' = '2000'`;
      });

      await t.step("evaluate-geofence re-evaluates a range", async () => {
        const res = await fetch(`${BASE}/evaluate-geofence`, {
          method: "POST",
          headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
          body: JSON.stringify({
            device_alias: ALIAS,
            from: new Date(Date.now() - 3600_000).toISOString(),
            to: new Date(Date.now() + 60_000).toISOString(),
          }),
        });
        assertEquals(res.status, 200, await res.clone().text());
        const r = await res.json();
        assert("events_created" in r);
      });
    } finally {
      await teardown();
    }
  },
});
