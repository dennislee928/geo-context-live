import { assert, assertEquals, assertFalse } from "@std/assert";
import { IngestRequest } from "./schemas.ts";

const now = () => new Date().toISOString();

const valid = () => ({
  observations: [{
    observed_at: now(),
    lat: 25.05,
    lon: 121.54,
    source: "ip:maxmind-geolite2",
    accuracy_radius_m: 5000,
    meta: { city: "Taipei", country: "TW", asn: "AS3462" },
  }],
  status: { observed_at: now(), uptime_s: 100, cpu_temp_c: 48.2, load1: 0.1, queue_depth: 0, agent_version: "0.1.0" },
});

Deno.test("a valid ingest request parses", () => {
  assert(IngestRequest.safeParse(valid()).success);
});

Deno.test("a null accuracy radius is allowed (provider gave none)", () => {
  const r = valid();
  (r.observations[0] as Record<string, unknown>).accuracy_radius_m = null;
  assert(IngestRequest.safeParse(r).success);
});

Deno.test("an IP address field is rejected anywhere", () => {
  const top = { ...valid(), ip: "203.0.113.9" };
  assertFalse(IngestRequest.safeParse(top).success);

  const obs = valid();
  (obs.observations[0] as Record<string, unknown>).ip = "203.0.113.9";
  assertFalse(IngestRequest.safeParse(obs).success);

  const meta = valid();
  (meta.observations[0].meta as Record<string, unknown>).ip_address = "203.0.113.9";
  assertFalse(IngestRequest.safeParse(meta).success);
});

Deno.test("out-of-range coordinates are rejected", () => {
  const r = valid();
  r.observations[0].lat = 90.5;
  assertFalse(IngestRequest.safeParse(r).success);
  const s = valid();
  s.observations[0].lon = -181;
  assertFalse(IngestRequest.safeParse(s).success);
});

Deno.test("future and very old timestamps are rejected", () => {
  const future = valid();
  future.observations[0].observed_at = new Date(Date.now() + 5 * 60_000).toISOString();
  assertFalse(IngestRequest.safeParse(future).success);
  const old = valid();
  old.observations[0].observed_at = new Date(Date.now() - 15 * 24 * 3600_000).toISOString();
  assertFalse(IngestRequest.safeParse(old).success);
});

Deno.test("unknown sources and oversized batches are rejected", () => {
  const src = valid();
  src.observations[0].source = "wifi";
  assertFalse(IngestRequest.safeParse(src).success);

  const big = valid();
  big.observations = Array.from({ length: 51 }, () => valid().observations[0]);
  assertFalse(IngestRequest.safeParse(big).success);

  const empty = valid();
  empty.observations = [];
  assertFalse(IngestRequest.safeParse(empty).success);
});

Deno.test("country codes must be two uppercase letters", () => {
  const r = valid();
  r.observations[0].meta.country = "Taiwan";
  const result = IngestRequest.safeParse(r);
  assertFalse(result.success);
  assertEquals(result.error?.issues[0].path.join("."), "observations.0.meta.country");
});
