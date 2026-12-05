"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  DEFAULT_DEVICE,
  RADII,
  WINDOWS,
  fetchMetrics,
  fetchTelemetry,
  type Loaded,
  type Radius,
  type SpatialMetrics,
  type Telemetry,
  type Window,
} from "@/lib/api";
import {
  CLASSIFICATION_LABEL,
  SOURCE_LABEL,
  ago,
  distance,
  isOffline,
  km,
  pct,
  seconds,
  sourceColor,
  utc,
} from "@/lib/format";
import { BenchmarkChart } from "./charts/BenchmarkChart";
import { ConfusionTable } from "./charts/ConfusionTable";
import { DailyErrorChart } from "./charts/DailyErrorChart";
import { ErrorBySource } from "./charts/ErrorBySource";
import { StorageMeter } from "./charts/StorageMeter";
import { GeofenceSchematic } from "./GeofenceSchematic";

// MapLibre reads `window` when imported: load it in the browser only.
const LocationMap = dynamic(() => import("./LocationMap"), {
  ssr: false,
  loading: () => <div className="map" aria-busy="true" />,
});

const REFRESH_MS = 60_000;
const WINDOW_LABEL: Record<Window, string> = { "24h": "24 h", "7d": "7 days", "30d": "30 days", all: "All" };

function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  format,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  format: (v: T) => string;
}) {
  return (
    <div role="group" aria-label={label}>
      <span className="control-label">{label}</span>
      <span className="segmented">
        {options.map((o) => (
          <button key={String(o)} type="button" aria-pressed={o === value} onClick={() => onChange(o)}>
            {format(o)}
          </button>
        ))}
      </span>
    </div>
  );
}

export function Dashboard() {
  const params = useSearchParams();
  const device = params.get("device") ?? DEFAULT_DEVICE;
  const [window, setWindow] = useState<Window>("7d");
  const [radius, setRadius] = useState<Radius>(5000);
  const [metrics, setMetrics] = useState<Loaded<SpatialMetrics> | null>(null);
  const [telemetry, setTelemetry] = useState<Loaded<Telemetry> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [m, t] = await Promise.all([fetchMetrics(device, window, radius), fetchTelemetry(device)]);
        if (cancelled) return;
        setMetrics(m);
        setTelemetry(t);
        setError(null);
        setNow(Date.now());
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [device, window, radius]);

  if (error && !metrics) {
    return (
      <div className="banner" role="alert">
        Could not load data for “{device}” ({error}), and no saved snapshot is available.
      </div>
    );
  }
  if (!metrics || !telemetry) return <p className="muted">Loading live data…</p>;

  const m = metrics.data;
  const g = m.geofence_status;
  const offline = isOffline(m.device.last_seen_at, now);
  const synthetic = m.device.is_synthetic;
  const primary = g.sources.find((s) => s.source === "ip:maxmind-geolite2") ?? g.sources[0];
  const totalN = m.error_by_source.reduce((a, s) => a + s.n, 0);
  const latestCells = new Map<string, string>();
  for (const f of telemetry.data.features) {
    const cur = latestCells.get(f.properties.source);
    if (!cur || f.properties.observed_at > cur.split("|")[0]) {
      latestCells.set(f.properties.source, `${f.properties.observed_at}|${f.geometry.coordinates.join(",")}`);
    }
  }
  const cells = [...latestCells.values()].map((v) => v.split("|")[1]);
  const sharedCell = cells.length > 1 && new Set(cells).size === 1;
  const completeness = m.error_by_source.length
    ? Math.min(...m.error_by_source.map((s) => s.completeness ?? 0))
    : null;

  return (
    <>
      <h1>
        Live spatial telemetry {synthetic && <span className="tag-synthetic">Synthetic data</span>}
      </h1>
      <p className="subtitle">
        Device <strong>{m.device.alias}</strong> · coordinate system {g.crs} · computed by PostgreSQL + PostGIS · updated{" "}
        {utc(m.generated_at)}
      </p>

      {!metrics.live && (
        <div className="banner" role="status">
          The live service is unreachable — showing the last static results, saved {utc(metrics.snapshotAt)}.
        </div>
      )}
      {metrics.live && offline && (
        <div className="banner" role="status">
          Pi offline — no report for {ago(m.device.last_seen_at, now)}. Showing the latest data received (
          {utc(m.device.last_seen_at)}).
        </div>
      )}

      <div className="controls">
        <Segmented label="Window" options={WINDOWS} value={window} onChange={setWindow} format={(w) => WINDOW_LABEL[w]} />
        <Segmented label="Geofence radius" options={RADII} value={radius} onChange={setRadius} format={(r) => `${r / 1000} km`} />
      </div>

      <section className="tiles" aria-label="Current status">
        <div className="tile">
          <div className="label">Device</div>
          <div className="value">{m.device.alias}</div>
          <div className="note">
            <span
              className="dot"
              aria-hidden="true"
              style={{
                display: "inline-block",
                width: 8,
                height: 8,
                borderRadius: "50%",
                marginRight: 6,
                background: offline ? "var(--critical)" : "var(--good)",
              }}
            />
            {offline ? "offline" : "online"} · last seen {ago(m.device.last_seen_at, now)}
          </div>
        </div>
        <div className="tile">
          <div className="label">Location sources</div>
          <div className="value">{g.sources.length}</div>
          <div className="note">{g.sources.map((s) => SOURCE_LABEL[s.source]).join(" · ") || "none"}</div>
        </div>
        <div className="tile">
          <div className="label">Distance from reference</div>
          <div className="value">{km(primary?.distance_km)}</div>
          <div className="note">{primary ? SOURCE_LABEL[primary.source] : "no estimate"} · rounded to 0.1 km</div>
        </div>
        <div className="tile">
          <div className="label">{radius / 1000} km geofence</div>
          <div className="value">{primary?.inside == null ? "—" : primary.inside ? "INSIDE" : "OUTSIDE"}</div>
          <div className="note">{primary ? CLASSIFICATION_LABEL[primary.classification] : "—"} (with uncertainty)</div>
        </div>
        <div className="tile">
          <div className="label">Completeness ({WINDOW_LABEL[window]})</div>
          <div className="value">{pct(completeness)}</div>
          <div className="note">{totalN.toLocaleString("en-GB")} observations · expected one per 5 min per source</div>
        </div>
      </section>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <section className="card" aria-labelledby="map-h">
          <h2 id="map-h">Generalised location estimates</h2>
          <p className="subtitle">
            0.01° grid cells (≈{distance(m.privacy.grid_resolution_lat_m)}), 5-minute bins; circles show each provider’s
            claimed accuracy for the latest estimate.
          </p>
          <div className="legend">
            {g.sources.map((s) => (
              <span key={s.source}>
                <span className="key" style={{ background: sourceColor(s.source), borderRadius: "50%" }} />
                {SOURCE_LABEL[s.source]}
                {s.accuracy_radius_m == null ? " (no accuracy radius)" : ` (±${distance(s.accuracy_radius_m)})`}
              </span>
            ))}
          </div>
          <LocationMap telemetry={telemetry.data} />
          {sharedCell && (
            <p className="muted small" style={{ margin: "8px 0 0" }}>
              The latest estimates from both sources fall in the same 0.01° grid cell, so their points overlap: the
              generalisation hides differences smaller than about 1 km.
            </p>
          )}
        </section>

        <section className="card" aria-labelledby="geofence-h">
          <h2 id="geofence-h">Geofence status</h2>
          <p className="subtitle">
            <code>ST_DWithin</code> against the reference location; uncertainty from <code>ST_Buffer</code> ∩ geofence
            in a local UTM projection.
          </p>
          <GeofenceSchematic sources={g.sources} radiusM={radius} />
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Distance</th>
                  <th>Point inside</th>
                  <th>With uncertainty</th>
                  <th>Observed (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {g.sources.map((s) => (
                  <tr key={s.source}>
                    <td>{SOURCE_LABEL[s.source]}</td>
                    <td>{km(s.distance_km)}</td>
                    <td>{s.inside == null ? "—" : s.inside ? "yes" : "no"}</td>
                    <td>{CLASSIFICATION_LABEL[s.classification]}</td>
                    <td>{utc(s.observed_at).replace(" UTC", "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <section className="card" aria-labelledby="error-h">
          <h2 id="error-h">Location error by source</h2>
          <p className="subtitle">
            e = ST_Distance(estimate, reference), {WINDOW_LABEL[window].toLowerCase()} window. The reference is a public
            landmark proxy, not the device’s exact position.
          </p>
          <ErrorBySource stats={m.error_by_source} />
        </section>
        <section className="card" aria-labelledby="daily-h">
          <h2 id="daily-h">Median error per day</h2>
          <p className="subtitle">From daily rollups, which are kept after raw rows are purged.</p>
          <DailyErrorChart rows={m.daily} />
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }} aria-labelledby="cls-h">
        <h2 id="cls-h">Geofence classification accuracy</h2>
        <p className="subtitle">Would a geofence decision made from the IP estimate match the decision for the reference location?</p>
        <ConfusionTable gc={m.geofence_classification} />
      </section>

      <section className="card" style={{ marginTop: 16 }} aria-labelledby="bench-h">
        <h2 id="bench-h">
          Spatial index benchmark <span className="tag-synthetic">Synthetic data</span>
        </h2>
        <p className="subtitle">
          <code>EXPLAIN (ANALYZE)</code> of <code>ST_DWithin</code> on a geography column: GiST index vs sequential scan.
        </p>
        <BenchmarkChart runs={m.benchmarks} />
      </section>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <section className="card" aria-labelledby="storage-h">
          <h2 id="storage-h">Storage budget</h2>
          <p className="subtitle">Supabase Free plan: 500 MB. Capacity-driven retention instead of a fixed period.</p>
          <StorageMeter s={m.storage} />
        </section>
        <section className="card" aria-labelledby="quality-h">
          <h2 id="quality-h">Data quality and privacy</h2>
          <div className="table-scroll">
            <table className="data">
              <tbody>
                {m.error_by_source.map((s) => (
                  <tr key={s.source}>
                    <td>{SOURCE_LABEL[s.source]} ingest latency</td>
                    <td>
                      P50 {seconds(s.ingest_latency_p50_s)} · P95 {seconds(s.ingest_latency_p95_s)}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>Distance between sources (median)</td>
                  <td>
                    {distance(m.source_comparison.distance_median_m)} over {m.source_comparison.pairs} pairs
                  </td>
                </tr>
                <tr>
                  <td>Spatial events</td>
                  <td>
                    {Object.entries(m.events)
                      .map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`)
                      .join(" · ") || "none"}
                  </td>
                </tr>
                <tr>
                  <td>Public spatial resolution</td>
                  <td>
                    {m.privacy.grid_resolution_deg}° grid (≈{distance(m.privacy.grid_resolution_lat_m)})
                  </td>
                </tr>
                <tr>
                  <td>Public distance resolution</td>
                  <td>{distance(m.privacy.distance_resolution_m)}</td>
                </tr>
                <tr>
                  <td>Public time resolution</td>
                  <td>{m.privacy.time_resolution}</td>
                </tr>
                <tr>
                  <td>Stored about the device’s IP address</td>
                  <td>nothing</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
