// Display rules shared by every view (and mirrored by the email image renderer).

import type { Classification, Source } from "./api";

export const SOURCE_LABEL: Record<Source, string> = {
  "ip:maxmind-geolite2": "MaxMind GeoLite2",
  "ip:ip2location-lite": "IP2Location LITE",
  reference: "Reference",
  gnss: "GNSS",
};

/** Fixed categorical slot per source: color follows the entity, never its rank. */
export const SOURCE_SLOT: Record<Source, 1 | 2 | 3 | 4> = {
  "ip:maxmind-geolite2": 1,
  "ip:ip2location-lite": 2,
  reference: 3,
  gnss: 4,
};

export function sourceColor(s: Source): string {
  return `var(--series-${SOURCE_SLOT[s]})`;
}

export const CLASSIFICATION_LABEL: Record<Classification, string> = {
  certainly_inside: "Certainly inside",
  ambiguous: "Ambiguous",
  certainly_outside: "Certainly outside",
  unknown: "Uncertainty unknown",
};

/** Distance in metres -> "850 m" / "1.5 km" / "22 km". */
export function distance(m: number | null | undefined): string {
  if (m == null || !Number.isFinite(m)) return "—";
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  if (m < 10_000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000)} km`;
}

export function km(v: number | null | undefined): string {
  return v == null ? "—" : `${v.toFixed(1)} km`;
}

export function pct(v: number | null | undefined, digits = 0): string {
  return v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(digits)}%`;
}

export function ms(v: number | null | undefined): string {
  if (v == null) return "—";
  if (v < 1) return `${v.toFixed(2)} ms`;
  if (v < 100) return `${v.toFixed(1)} ms`;
  return `${Math.round(v).toLocaleString("en-GB")} ms`;
}

export function seconds(v: number | null | undefined): string {
  if (v == null) return "—";
  return v < 60 ? `${v.toFixed(1)} s` : `${(v / 60).toFixed(1)} min`;
}

export function count(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`;
  return String(v);
}

export function bytes(v: number): string {
  if (v >= 1024 ** 3) return `${(v / 1024 ** 3).toFixed(2)} GB`;
  if (v >= 1024 ** 2) return `${(v / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.round(v / 1024)} kB`;
}

/** "2026-12-05 04:30 UTC" — always UTC, never the viewer's local zone. */
export function utc(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Seconds elapsed since `iso`, or null when there is no timestamp. */
export function secondsSince(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172_800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

/** The Pi reports every 5 minutes; three missed reports means offline. */
export const OFFLINE_AFTER_MS = 15 * 60 * 1000;

export function isOffline(lastSeen: string | null | undefined, now = Date.now()): boolean {
  return !lastSeen || now - new Date(lastSeen).getTime() > OFFLINE_AFTER_MS;
}
