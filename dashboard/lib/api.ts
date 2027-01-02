// Typed client for the public Supabase Edge Functions.
//
// The dashboard is a static site: every number comes from these endpoints at
// runtime (computed by PostGIS), or, when they are unreachable, from the
// snapshot in /results.json taken at build time. No API keys are involved.

export const FUNCTIONS_URL =
  process.env.NEXT_PUBLIC_FUNCTIONS_URL ?? "https://oprpkvnbumambsjazgwr.supabase.co/functions/v1";
export const DEFAULT_DEVICE = process.env.NEXT_PUBLIC_DEVICE_ALIAS ?? "pi-01";

export const WINDOWS = ["24h", "7d", "30d", "all"] as const;
export const RADII = [2000, 5000, 10000] as const;
export type Window = (typeof WINDOWS)[number];
export type Radius = (typeof RADII)[number];

export type Source = "ip:maxmind-geolite2" | "ip:ip2location-lite" | "reference" | "gnss";
export type Classification = "certainly_inside" | "ambiguous" | "certainly_outside" | "unknown";

export interface DeviceInfo {
  alias: string;
  is_synthetic: boolean;
  last_seen_at: string | null;
}

export interface SourceStatus {
  source: Source;
  inside: boolean | null;
  distance_km: number | null;
  observed_at: string;
  classification: Classification;
  accuracy_radius_m: number | null;
}

export interface GeofenceStatus {
  crs: string;
  radius_m: number;
  device_alias: string;
  is_synthetic: boolean;
  last_seen_at: string | null;
  sources: SourceStatus[];
}

export interface ErrorStats {
  source: Source;
  n: number;
  n_with_reference: number;
  expected_n: number;
  completeness: number | null;
  mean_m: number | null;
  median_m: number | null;
  p95_m: number | null;
  std_m: number | null;
  /** Share of observations whose real error is within the claimed accuracy radius. */
  accuracy_coverage: number | null;
  ingest_latency_p50_s: number | null;
  ingest_latency_p95_s: number | null;
}

export interface Confusion {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  accuracy: number | null;
  precision: number | null;
  recall: number | null;
}

export type ConfusionByRadius = Record<string, Confusion>;

export interface GeofenceClassification {
  design: { radii_m: number[]; bearings_deg: number[]; center_offsets_m: number[] };
  [source: string]: ConfusionByRadius | GeofenceClassification["design"];
}

export interface DailyRow {
  day: string;
  source: Source;
  n: number;
  expected_n: number;
  median_m: number | null;
  p95_m: number | null;
}

export interface LatencyStats {
  p50_ms: number;
  p95_ms: number;
  mean_ms: number;
}

export interface Benchmark {
  params: { n_points: number; radius_m: number; repeats: number };
  metrics: {
    gist: LatencyStats;
    seqscan: LatencyStats;
    speedup_p50: number | null;
    rows_matched_mean: number;
    gist_plan_used_index: boolean;
    seqscan_plan_used_seq_scan: boolean;
    table_bytes: number;
    index_bytes: number;
  };
  run_at: string;
  is_synthetic: boolean;
}

export interface StorageStatus {
  method: string;
  budget_bytes: number;
  db_size_bytes: number;
  effective_used_bytes: number;
  used_ratio: number;
  high_water: number;
  low_water: number;
  last_purge: string | null;
  oldest_raw_observation: string | null;
}

export interface SpatialMetrics {
  window: Window;
  generated_at: string;
  device: DeviceInfo;
  geofence_status: GeofenceStatus;
  error_by_source: ErrorStats[];
  geofence_classification: GeofenceClassification;
  source_comparison: {
    pairs: number;
    sources: Source[];
    distance_median_m: number | null;
    distance_p95_m: number | null;
    distance_max_m: number | null;
  };
  events: Partial<Record<"geofence_enter" | "geofence_exit" | "implausible_jump" | "source_disagreement", number>>;
  daily: DailyRow[];
  benchmarks: Benchmark[];
  privacy: {
    grid_resolution_deg: number;
    grid_resolution_lat_m: number;
    distance_resolution_m: number;
    time_resolution: string;
  };
  storage: StorageStatus;
}

export interface TelemetryFeature {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: {
    source: Source;
    observed_at: string;
    distance_km: number | null;
    accuracy_radius_m: number | null;
    is_synthetic: boolean;
  };
}

export interface Telemetry {
  type: "FeatureCollection";
  crs: string;
  device: DeviceInfo;
  features: TelemetryFeature[];
}

/**
 * ipapi.co is no longer a source and its stored rows are not published. The
 * database leaves them out; this also covers a backend that does not yet.
 */
const WITHDRAWN = "ip:ipapi";
const published = (x: { source: string }) => x.source !== WITHDRAWN;

export function publishedMetrics(m: SpatialMetrics): SpatialMetrics {
  const { [WITHDRAWN]: withdrawn, all_sources, ...classification } = m.geofence_classification as Record<string, ConfusionByRadius>;
  const compared: string[] = m.source_comparison.sources;
  return {
    ...m,
    geofence_status: { ...m.geofence_status, sources: m.geofence_status.sources.filter(published) },
    error_by_source: m.error_by_source.filter(published),
    daily: m.daily.filter(published),
    // A total that includes the withdrawn source cannot be corrected here: drop it.
    geofence_classification: (withdrawn || !all_sources
      ? classification
      : { ...classification, all_sources }) as unknown as GeofenceClassification,
    source_comparison: compared.includes(WITHDRAWN)
      ? { pairs: 0, sources: [], distance_median_m: null, distance_p95_m: null, distance_max_m: null }
      : m.source_comparison,
  };
}

export function publishedTelemetry(t: Telemetry): Telemetry {
  return { ...t, features: t.features.filter((f) => published(f.properties)) };
}

/** Build-time snapshot used when the live endpoints cannot be reached. */
export interface Snapshot {
  generated_at: string;
  device: string;
  telemetry: Telemetry;
  /** Keyed by `${window}:${radius}`. */
  metrics: Record<string, SpatialMetrics>;
}

export type Loaded<T> = { data: T; live: true } | { data: T; live: false; snapshotAt: string };

async function getJson<T>(url: string, timeoutMs = 10_000): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

let snapshotPromise: Promise<Snapshot | null> | null = null;
function loadSnapshot(): Promise<Snapshot | null> {
  snapshotPromise ??= getJson<Snapshot>("/results.json").catch(() => null);
  return snapshotPromise;
}

export function metricsUrl(device: string, window: Window, radius: Radius): string {
  const q = new URLSearchParams({ device, window, radius: String(radius) });
  return `${FUNCTIONS_URL}/spatial-metrics?${q}`;
}

export function telemetryUrl(device: string, limit: number): string {
  const q = new URLSearchParams({ device, limit: String(limit) });
  return `${FUNCTIONS_URL}/public-telemetry?${q}`;
}

export async function fetchMetrics(device: string, window: Window, radius: Radius): Promise<Loaded<SpatialMetrics>> {
  try {
    return { data: publishedMetrics(await getJson<SpatialMetrics>(metricsUrl(device, window, radius))), live: true };
  } catch (err) {
    const snap = await loadSnapshot();
    const data = snap?.device === device ? (snap.metrics[`${window}:${radius}`] ?? snap.metrics[`7d:${radius}`]) : undefined;
    if (!snap || !data) throw err;
    return { data: publishedMetrics(data), live: false, snapshotAt: snap.generated_at };
  }
}

export async function fetchTelemetry(device: string, limit = 288): Promise<Loaded<Telemetry>> {
  try {
    return { data: publishedTelemetry(await getJson<Telemetry>(telemetryUrl(device, limit))), live: true };
  } catch (err) {
    const snap = await loadSnapshot();
    if (!snap || snap.device !== device) throw err;
    return { data: publishedTelemetry(snap.telemetry), live: false, snapshotAt: snap.generated_at };
  }
}

/** Confusion matrices per source, without the design entry. */
export function confusionBySource(gc: GeofenceClassification): [string, ConfusionByRadius][] {
  return Object.entries(gc).filter(([k]) => k !== "design") as [string, ConfusionByRadius][];
}
