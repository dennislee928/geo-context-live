// Request validation. Objects are strict: unknown keys are rejected, so an IP
// address can never be smuggled in under a new field name.
import { z } from "zod";

export const LOCATION_SOURCES = ["ip:maxmind-geolite2", "ip:ip2location-lite", "ip:ipapi", "gnss"] as const;

const MAX_FUTURE_MS = 60_000;
const MAX_AGE_MS = 14 * 24 * 3600_000; // offline queue backlog limit

const isoTime = z.iso.datetime({ offset: true }).refine((s) => {
  const t = Date.parse(s);
  const now = Date.now();
  return t <= now + MAX_FUTURE_MS && t >= now - MAX_AGE_MS;
}, "must be within the last 14 days and not in the future");

const shortText = z.string().max(100);

export const ProviderMeta = z.strictObject({
  city: shortText.optional(),
  region: shortText.optional(),
  country: z.string().regex(/^[A-Z]{2}$/).optional(),
  asn: shortText.optional(),
  org: shortText.optional(),
  provider_version: shortText.optional(),
});

export const Observation = z.strictObject({
  observed_at: isoTime,
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  source: z.enum(LOCATION_SOURCES),
  accuracy_radius_m: z.number().min(0).max(20_000_000).nullable().optional(),
  meta: ProviderMeta.optional(),
});

export const DeviceStatus = z.strictObject({
  observed_at: isoTime,
  uptime_s: z.number().int().min(0).optional(),
  cpu_temp_c: z.number().min(-50).max(150).optional(),
  load1: z.number().min(0).max(1000).optional(),
  queue_depth: z.number().int().min(0).max(100_000).optional(),
  agent_version: z.string().max(40).optional(),
});

export const IngestRequest = z.strictObject({
  observations: z.array(Observation).min(1).max(50),
  status: DeviceStatus.optional(),
});

export type IngestRequest = z.infer<typeof IngestRequest>;

export const BenchmarkRequest = z.strictObject({
  n_points: z.number().int().min(1000).max(500_000),
  radius_m: z.number().int().min(100).max(100_000),
  repeats: z.number().int().min(3).max(50).default(15),
});

export const ReevaluateRequest = z.strictObject({
  device_alias: z.string().min(1).max(32),
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
});

export const MaintenanceRequest = z.strictObject({
  action: z.enum(["status", "enforce", "log"]),
});

/** Formats a zod error as a short message without echoing input values. */
export function describe(error: z.ZodError): string {
  return error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(body)"}: ${i.message}`).join("; ");
}
