// Draws the email/embed image of the live dashboard (Phase 8).
//
// Left: a schematic geofence view centred on the private reference location,
// with real distances but illustrative bearings (no coordinates are drawn, so
// the image reveals nothing the public API does not). Right: headline numbers.
// Text is ASCII only (5x7 bitmap font).

import { Canvas, hexToRgb, type Rgb, textWidth } from "./raster.ts";

export type Theme = "light" | "dark";

export interface EmbedSource {
  source: string;
  distanceKm: number | null;
  inside: boolean | null;
  classification: string;
  accuracyM: number | null;
}

export interface EmbedData {
  alias: string;
  isSynthetic: boolean;
  lastSeenAt: string | null;
  generatedAt: string;
  radiusM: number;
  sources: EmbedSource[];
  medianM: number | null;
  p95M: number | null;
  completeness: number | null;
  storageRatio: number;
  highWater: number;
  lowWater: number;
}

// Palette slots (indices into the canvas palette).
const BG = 0,
  TEXT = 1,
  TEXT2 = 2,
  GRID = 3,
  ACCENT = 4,
  S1 = 5,
  S2 = 6,
  GOOD = 7,
  WARNING = 8,
  CRITICAL = 9;
const ACTIVE_FILL = 10, S1_TINT = 11, S2_TINT = 12, BORDER = 13;

const THEMES: Record<Theme, string[]> = {
  light: [
    "#ffffff",
    "#191919",
    "#666666",
    "#e7e7e7",
    "#257de0",
    "#257de0",
    "#f47230",
    "#0aac23",
    "#fbb315",
    "#dc3c3d",
    "#eef5fd",
    "#dbeafb",
    "#fde6da",
    "#d9d9d9",
  ],
  dark: [
    "#191919",
    "#efefef",
    "#9c9c9c",
    "#303030",
    "#338ced",
    "#338ced",
    "#e76624",
    "#0aac23",
    "#fbb315",
    "#dc3c3d",
    "#1c2633",
    "#1e3550",
    "#3a2518",
    "#333333",
  ],
};

export function palette(theme: Theme): Rgb[] {
  return THEMES[theme].map(hexToRgb);
}

const SOURCE: Record<
  string,
  { label: string; color: number; tint: number; bearing: number }
> = {
  "ip:maxmind-geolite2": {
    label: "MaxMind",
    color: S1,
    tint: S1_TINT,
    bearing: -40,
  },
  "ip:ip2location-lite": {
    label: "IP2Loc",
    color: S2,
    tint: S2_TINT,
    bearing: 40,
  },
};
const RADII_M = [2000, 5000, 10000];
export const OFFLINE_AFTER_MS = 15 * 60 * 1000;

export function aspectHeight(width: number): number {
  return Math.round(width * 0.625);
}

function km(v: number | null): string {
  return v == null ? "-" : `${v.toFixed(1)} km`;
}

function dist(m: number | null): string {
  if (m == null) return "-";
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  if (m < 10_000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000)} km`;
}

function pct(v: number | null, digits = 0): string {
  return v == null ? "-" : `${(v * 100).toFixed(digits)}%`;
}

function utc(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "-"
    : `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

const CLASS_LABEL: Record<string, string> = {
  certainly_inside: "certainly inside",
  certainly_outside: "certainly outside",
  ambiguous: "ambiguous",
  unknown: "unknown (no radius)",
};

/** Maps the fn_spatial_metrics document to the fields the image shows. */
// deno-lint-ignore no-explicit-any
export function toEmbedData(m: any): EmbedData {
  const g = m.geofence_status ?? {};
  const sources: EmbedSource[] = (g.sources ?? []).map((
    s: Record<string, unknown>,
  ) => ({
    source: String(s.source),
    distanceKm: (s.distance_km as number | null) ?? null,
    inside: (s.inside as boolean | null) ?? null,
    classification: String(s.classification ?? "unknown"),
    accuracyM: (s.accuracy_radius_m as number | null) ?? null,
  }));
  const stats: Record<string, unknown>[] = m.error_by_source ?? [];
  const primary = stats.find((s) => s.source === "ip:maxmind-geolite2") ??
    stats[0];
  const completeness = stats.length
    ? Math.min(...stats.map((s) => (s.completeness as number | null) ?? 0))
    : null;
  return {
    alias: String(m.device?.alias ?? g.device_alias ?? "device"),
    isSynthetic: Boolean(m.device?.is_synthetic),
    lastSeenAt: m.device?.last_seen_at ?? null,
    generatedAt: String(m.generated_at ?? new Date().toISOString()),
    radiusM: Number(g.radius_m ?? 5000),
    sources,
    medianM: (primary?.median_m as number | null) ?? null,
    p95M: (primary?.p95_m as number | null) ?? null,
    completeness,
    storageRatio: Number(m.storage?.used_ratio ?? 0),
    highWater: Number(m.storage?.high_water ?? 0.8),
    lowWater: Number(m.storage?.low_water ?? 0.7),
  };
}

export interface DrawOptions {
  theme: Theme;
  width: number;
  /** 0..1: grows the uncertainty circles and the storage bar (GIF frames). */
  progress?: number;
  now?: number;
}

export function drawDashboard(d: EmbedData, opts: DrawOptions): Canvas {
  const W = opts.width;
  const H = aspectHeight(W);
  const k = W / 600;
  const S = (v: number) => Math.round(v * k);
  const fs = (n: number) => Math.max(1, Math.round(n * k));
  const p = opts.progress ?? 1;
  const now = opts.now ?? Date.now();
  const c = new Canvas(W, H, palette(opts.theme), BG);

  // Frame.
  c.fillRect(0, 0, W, 1, BORDER);
  c.fillRect(0, H - 1, W, 1, BORDER);
  c.fillRect(0, 0, 1, H, BORDER);
  c.fillRect(W - 1, 0, 1, H, BORDER);

  // ---- Left: schematic geofence view.
  const cx = S(150), cy = S(178), rMax = S(140);
  const maxKm = Math.max(
    10,
    ...d.sources.map((s) => (s.distanceKm ?? 0) + (s.accuracyM ?? 0) / 1000),
  ) * 1.08;
  const px = (kmv: number) => (kmv / maxKm) * rMax;
  const activeR = px(d.radiusM / 1000);
  c.disc(cx, cy, activeR, ACTIVE_FILL);
  for (const r of RADII_M) {
    const rr = px(r / 1000);
    const active = r === d.radiusM;
    c.ring(cx, cy, rr, active ? ACCENT : GRID, active ? Math.max(2, fs(2)) : 1);
  }
  for (const s of d.sources) {
    const meta = SOURCE[s.source];
    if (!meta || s.distanceKm == null) continue;
    const a = ((meta.bearing - 90) * Math.PI) / 180;
    const x = cx + Math.cos(a) * px(s.distanceKm);
    const y = cy + Math.sin(a) * px(s.distanceKm);
    if (s.accuracyM != null && s.accuracyM > 0) {
      const ur = px(s.accuracyM / 1000) * p;
      c.disc(x, y, ur, meta.tint);
      c.ring(x, y, ur, meta.color, Math.max(1, fs(1.5)));
    } else {
      c.ring(x, y, S(12), meta.color, Math.max(1, fs(1.5)), [S(4), S(3)]);
    }
  }
  // Re-stroke the active geofence over the tints so its boundary stays visible.
  c.ring(cx, cy, activeR, ACCENT, Math.max(2, fs(2)));
  for (const r of RADII_M) {
    const label = `${r / 1000} km`;
    const lw = textWidth(label, fs(1));
    const ly = cy + px(r / 1000) + S(4);
    c.fillRect(cx - lw / 2 - S(2), ly - S(1), lw + S(4), S(9), BG);
    c.text(cx - lw / 2, ly, label, r === d.radiusM ? TEXT : TEXT2, fs(1));
  }
  c.disc(cx, cy, S(3.5), TEXT);
  for (const s of d.sources) {
    const meta = SOURCE[s.source];
    if (!meta || s.distanceKm == null) continue;
    const a = ((meta.bearing - 90) * Math.PI) / 180;
    const x = cx + Math.cos(a) * px(s.distanceKm);
    const y = cy + Math.sin(a) * px(s.distanceKm);
    c.disc(x, y, S(5), BG);
    c.disc(x, y, S(4), meta.color);
    // Labels sit beside the point, on the side of its (illustrative) bearing,
    // so two nearby estimates never cover each other's label. The colour key
    // on the right names the source, so the label only carries the distance.
    const label = km(s.distanceKm);
    const lw = textWidth(label, fs(1));
    const left = meta.bearing < 0;
    const lx = Math.min(
      Math.max(S(4), left ? x - S(9) - lw : x + S(9)),
      S(298) - lw,
    );
    c.fillRect(lx - S(2), y - S(5), lw + S(4), S(11), BG);
    c.text(lx, y - S(3), label, TEXT, fs(1));
  }
  const refLabel = "reference";
  c.text(
    cx - textWidth(refLabel, fs(1)) / 2,
    cy + S(7),
    refLabel,
    TEXT2,
    fs(1),
  );
  c.text(S(10), S(10), "directions illustrative", TEXT2, fs(1));
  c.text(S(10), S(22), "IP2Location LITE - ip2location.com", TEXT2, fs(1));

  // ---- Right: headline numbers.
  const x0 = S(316);
  // Integer font scales can overshoot the panel at some widths: step down to fit.
  const fit = (t: string, n: number) => {
    let sc = fs(n);
    while (sc > 1 && textWidth(t, sc) > W - x0 - S(10)) sc--;
    return sc;
  };
  let y = S(18);
  c.text(x0, y, "GeoContext Live", TEXT, fit("GeoContext Live", 3));
  y += S(28);
  c.text(x0, y, "PostGIS  EPSG:4326", TEXT2, fit("PostGIS  EPSG:4326", 2));
  y += S(30);

  const primary = d.sources.find((s) => s.source === "ip:maxmind-geolite2") ??
    d.sources[0];
  c.text(
    x0,
    y,
    `${d.radiusM / 1000} km geofence`,
    TEXT2,
    fit(`${d.radiusM / 1000} km geofence`, 2),
  );
  y += S(20);
  const verdict = primary?.inside == null
    ? "NO DATA"
    : primary.inside
    ? "INSIDE"
    : "OUTSIDE";
  c.text(x0, y, verdict, TEXT, fit(verdict, 4));
  y += S(34);
  if (primary) {
    c.text(
      x0,
      y,
      `uncertainty: ${
        CLASS_LABEL[primary.classification] ?? primary.classification
      }`,
      TEXT2,
      fit(
        `uncertainty: ${
          CLASS_LABEL[primary.classification] ?? primary.classification
        }`,
        1,
      ),
    );
  }
  y += S(24);

  for (const s of d.sources) {
    const meta = SOURCE[s.source];
    if (!meta) continue;
    c.fillRect(x0, y + S(1), S(10), S(10), meta.color);
    c.text(
      x0 + S(16),
      y,
      `${meta.label.padEnd(8)}${km(s.distanceKm)}`,
      TEXT,
      fs(2),
    );
    y += S(20);
  }
  y += S(8);
  c.text(
    x0,
    y,
    `median error ${dist(d.medianM)}`,
    TEXT,
    fit(`median error ${dist(d.medianM)}`, 2),
  );
  y += S(20);
  c.text(
    x0,
    y,
    `P95 error    ${dist(d.p95M)}`,
    TEXT,
    fit(`P95 error    ${dist(d.p95M)}`, 2),
  );
  y += S(20);
  c.text(
    x0,
    y,
    `completeness ${pct(d.completeness)}`,
    TEXT,
    fit(`completeness ${pct(d.completeness)}`, 2),
  );
  y += S(28);

  // Storage meter: fill colour carries the state, the label says it in words.
  const ratio = Math.min(1, Math.max(0, d.storageRatio));
  const state = ratio >= d.highWater ? CRITICAL : ratio >= 0.6 ? WARNING : GOOD;
  c.text(
    x0,
    y,
    `storage ${pct(ratio, 1)} of 500 MB`,
    TEXT2,
    fit(`storage ${pct(ratio, 1)} of 500 MB`, 1.5),
  );
  y += S(22);
  const barW = S(266);
  c.fillRect(x0, y, barW, S(8), GRID);
  c.fillRect(x0, y, Math.max(S(2), barW * ratio * p), S(8), state);
  for (const w of [d.lowWater, d.highWater]) {
    c.fillRect(x0 + barW * w, y - S(3), Math.max(1, S(1.5)), S(14), TEXT2);
  }

  // ---- Footer.
  const fy = H - S(22);
  c.text(S(10), fy, `last report ${utc(d.lastSeenAt)}`, TEXT2, fs(2));
  const offline = !d.lastSeenAt ||
    now - new Date(d.lastSeenAt).getTime() > OFFLINE_AFTER_MS;
  const flag = d.isSynthetic ? "SYNTHETIC" : offline ? "PI OFFLINE" : "LIVE";
  const fw = textWidth(flag, fs(2));
  const fx = W - S(10) - fw;
  c.fillRect(
    fx - S(14),
    fy + S(2),
    S(8),
    S(8),
    d.isSynthetic ? TEXT2 : offline ? CRITICAL : GOOD,
  );
  c.text(fx, fy, flag, TEXT, fs(2));
  return c;
}

/** Shown when the database is unreachable and no earlier image exists: never a broken <img>. */
export function drawUnavailable(opts: DrawOptions): Canvas {
  const W = opts.width;
  const H = aspectHeight(W);
  const k = W / 600;
  const S = (v: number) => Math.round(v * k);
  const fs = (n: number) => Math.max(1, Math.round(n * k));
  const c = new Canvas(W, H, palette(opts.theme), BG);
  c.fillRect(0, 0, W, 1, BORDER);
  c.fillRect(0, H - 1, W, 1, BORDER);
  c.fillRect(0, 0, 1, H, BORDER);
  c.fillRect(W - 1, 0, 1, H, BORDER);
  const lines: [string, number, number][] = [
    ["GeoContext Live", TEXT, fs(3)],
    ["Live data is temporarily unavailable.", TEXT2, fs(2)],
    ["Open the dashboard for the latest results.", TEXT2, fs(2)],
  ];
  let y = S(140);
  for (const [t, col, sc] of lines) {
    c.text((W - textWidth(t, sc)) / 2, y, t, col, sc);
    y += S(34);
  }
  return c;
}
