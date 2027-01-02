// Missing-data warning: has a source, or the Pi itself, stopped sending?
// Worked out from what spatial-metrics already returns, so it needs no new
// database view and also works against a database that is not yet migrated.

import type { Source, SpatialMetrics } from "./api";
import { isOffline } from "./format";

/** The Pi sends one report per source every 5 minutes. */
const INTERVAL_MS = 5 * 60 * 1000;
/** As for "offline": a shorter gap is normal. */
const MISSED_BEFORE_WARNING = 3;
/**
 * The sources the agent sends on that interval. Nothing here sends GNSS on a
 * schedule, so its silence cannot be judged.
 */
const PERIODIC: Source[] = ["ip:maxmind-geolite2", "ip:ip2location-lite"];

export interface Gap {
  since: string;
  /** Expected reports that did not arrive. */
  missing: number;
}

export interface Outage {
  pi: Gap | null;
  sources: (Gap & { source: Source })[];
}

const time = (iso: string) => new Date(iso).getTime();

export function outage(m: SpatialMetrics, now: number): Outage {
  const lastSeen = m.device.last_seen_at;
  // A device or source that has never reported is not installed yet.
  if (!lastSeen) return { pi: null, sources: [] };
  const pi = isOffline(lastSeen, now) ? { since: lastSeen, missing: Math.floor((now - time(lastSeen)) / INTERVAL_MS) } : null;
  // Sources are compared with the Pi's own last report, not with now, so that a
  // silent Pi is not also reported as every source having stopped.
  const sources = m.geofence_status.sources
    .filter((s) => PERIODIC.includes(s.source))
    .map((s) => ({
      source: s.source,
      since: s.observed_at,
      // observed_at is rounded down by up to one interval: count one fewer.
      missing: Math.floor((time(lastSeen) - time(s.observed_at)) / INTERVAL_MS) - 1,
    }))
    .filter((s) => s.missing >= MISSED_BEFORE_WARNING);
  return { pi, sources };
}
