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
import { useT } from "@/lib/i18n";
import {
  SOURCE_LABEL,
  distance,
  isOffline,
  km,
  pct,
  seconds,
  secondsSince,
  sourceColor,
  utc,
} from "@/lib/format";
import { outage } from "@/lib/outage";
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
  const t = useT();
  const T = t.dash;
  const params = useSearchParams();
  const preview = params.get("view") === "preview";
  const [mapReady, setMapReady] = useState(false);

  // The snapshot view is a fixed 1200x750 frame without site header or footer.
  useEffect(() => {
    if (!preview) return;
    document.body.classList.add("preview-mode");
    return () => document.body.classList.remove("preview-mode");
  }, [preview]);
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
        {T.loadFailed(device, error)}
      </div>
    );
  }
  if (!metrics || !telemetry) return <p className="muted">{t.common.loading}</p>;

  const m = metrics.data;
  const g = m.geofence_status;
  const offline = isOffline(m.device.last_seen_at, now);
  const synthetic = m.device.is_synthetic;
  // A saved snapshot says nothing about what has arrived since.
  const gaps = metrics.live ? outage(m, now) : null;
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
  const ago = (iso: string | null | undefined) => {
    const s = secondsSince(iso, now);
    return s == null ? t.common.never : t.ago(s);
  };
  const WINDOW_LABEL = t.window;
  const CLASSIFICATION_LABEL = t.classification;
  const completeness = m.error_by_source.length
    ? Math.min(...m.error_by_source.map((s) => s.completeness ?? 0))
    : null;

  if (preview) {
    return (
      <PreviewFrame
        ready={mapReady}
        live={metrics.live}
        generatedAt={m.generated_at}
        header={
          <>
            <h1>
              GeoContext Live — {T.title} {synthetic && <span className="tag-synthetic">{t.common.synthetic}</span>}
            </h1>
            <p className="subtitle">{T.subtitle(m.device.alias, g.crs, utc(m.generated_at))}</p>
          </>
        }
        tiles={
          <section className="tiles" aria-label={T.currentStatus}>
            <div className="tile">
              <div className="label">{T.device}</div>
              <div className="value">{m.device.alias}</div>
              <div className="note">
                {offline ? T.offline : T.online} · {T.lastSeen(ago(m.device.last_seen_at))}
              </div>
            </div>
            <div className="tile">
              <div className="label">{T.distance}</div>
              <div className="value">{km(primary?.distance_km)}</div>
              <div className="note">{primary ? SOURCE_LABEL[primary.source] : T.noEstimate}</div>
            </div>
            <div className="tile">
              <div className="label">{T.geofence(radius / 1000)}</div>
              <div className="value">{primary?.inside == null ? "—" : primary.inside ? t.common.inside : t.common.outside}</div>
              <div className="note">{primary ? CLASSIFICATION_LABEL[primary.classification] : "—"}</div>
            </div>
            <div className="tile">
              <div className="label">{T.completeness(WINDOW_LABEL[window])}</div>
              <div className="value">{pct(completeness)}</div>
              <div className="note">{T.observations(totalN.toLocaleString("en-GB"))}</div>
            </div>
          </section>
        }
        map={<LocationMap telemetry={telemetry.data} label={T.mapLabel} onIdle={() => setMapReady(true)} />}
        side={
          <>
            <h2>{T.geofenceTitle}</h2>
            <GeofenceSchematic sources={g.sources} radiusM={radius} />
          </>
        }
      />
    );
  }

  return (
    <>
      <h1>
        {T.title} {synthetic && <span className="tag-synthetic">{t.common.synthetic}</span>}
      </h1>
      <p className="subtitle">{T.subtitle(m.device.alias, g.crs, utc(m.generated_at))}</p>
      <p className="small" style={{ margin: "0 0 8px" }}>
        <a href="/email/">{T.emailLink}</a>
      </p>

      {!metrics.live && (
        <div className="banner" role="status">
          {T.snapshotBanner(utc(metrics.snapshotAt))}
        </div>
      )}
      {gaps?.pi && (
        <div className="banner" role="status">
          {T.piStopped(utc(gaps.pi.since), ago(gaps.pi.since), gaps.pi.missing)}
        </div>
      )}
      {gaps?.sources.map((s) => (
        <div className="banner" role="status" key={s.source}>
          {T.sourceStopped(SOURCE_LABEL[s.source], utc(s.since), s.missing)}
        </div>
      ))}

      <div className="controls">
        <Segmented label={T.window} options={WINDOWS} value={window} onChange={setWindow} format={(w) => WINDOW_LABEL[w]} />
        <Segmented label={T.radius} options={RADII} value={radius} onChange={setRadius} format={(r) => `${r / 1000} km`} />
      </div>

      <section className="tiles" aria-label={T.currentStatus}>
        <div className="tile">
          <div className="label">{T.device}</div>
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
            {offline ? T.offline : T.online} · {T.lastSeen(ago(m.device.last_seen_at))}
          </div>
        </div>
        <div className="tile">
          <div className="label">{T.sources}</div>
          <div className="value">{g.sources.length}</div>
          <div className="note">{g.sources.map((s) => SOURCE_LABEL[s.source]).join(" · ") || t.common.none}</div>
        </div>
        <div className="tile">
          <div className="label">{T.distance}</div>
          <div className="value">{km(primary?.distance_km)}</div>
          <div className="note">{primary ? SOURCE_LABEL[primary.source] : T.noEstimate} · {T.rounded}</div>
        </div>
        <div className="tile">
          <div className="label">{T.geofence(radius / 1000)}</div>
          <div className="value">{primary?.inside == null ? "—" : primary.inside ? t.common.inside : t.common.outside}</div>
          <div className="note">{primary ? CLASSIFICATION_LABEL[primary.classification] : "—"} {T.withUncertainty}</div>
        </div>
        <div className="tile">
          <div className="label">{T.completeness(WINDOW_LABEL[window])}</div>
          <div className="value">{pct(completeness)}</div>
          <div className="note">{T.observations(totalN.toLocaleString("en-GB"))}</div>
        </div>
      </section>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <section className="card" aria-labelledby="map-h">
          <h2 id="map-h">{T.mapTitle}</h2>
          <p className="subtitle">{T.mapSubtitle(distance(m.privacy.grid_resolution_lat_m))}</p>
          <div className="legend">
            {g.sources.map((s) => (
              <span key={s.source}>
                <span className="key" style={{ background: sourceColor(s.source), borderRadius: "50%" }} />
                {SOURCE_LABEL[s.source]}
                {s.accuracy_radius_m == null ? T.noRadius : ` (±${distance(s.accuracy_radius_m)})`}
              </span>
            ))}
          </div>
          <LocationMap telemetry={telemetry.data} label={T.mapLabel} />
          {sharedCell && (
            <p className="muted small" style={{ margin: "8px 0 0" }}>
              {T.sharedCell}
            </p>
          )}
        </section>

        <section className="card" aria-labelledby="geofence-h">
          <h2 id="geofence-h">{T.geofenceTitle}</h2>
          <p className="subtitle">{T.geofenceSubtitle}</p>
          <GeofenceSchematic sources={g.sources} radiusM={radius} />
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>{t.common.source}</th>
                  <th>{T.colDistance}</th>
                  <th>{T.colPointInside}</th>
                  <th>{T.colWithUncertainty}</th>
                  <th>{T.colObserved}</th>
                </tr>
              </thead>
              <tbody>
                {g.sources.map((s) => (
                  <tr key={s.source}>
                    <td>{SOURCE_LABEL[s.source]}</td>
                    <td>{km(s.distance_km)}</td>
                    <td>{s.inside == null ? "—" : s.inside ? t.common.yes : t.common.no}</td>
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
          <h2 id="error-h">{T.errorTitle}</h2>
          <p className="subtitle">{T.errorSubtitle(WINDOW_LABEL[window].toLowerCase())}</p>
          <ErrorBySource stats={m.error_by_source} />
        </section>
        <section className="card" aria-labelledby="daily-h">
          <h2 id="daily-h">{T.dailyTitle}</h2>
          <p className="subtitle">{T.dailySubtitle}</p>
          <DailyErrorChart rows={m.daily} />
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }} aria-labelledby="cls-h">
        <h2 id="cls-h">{T.clsTitle}</h2>
        <p className="subtitle">{T.clsSubtitle}</p>
        <ConfusionTable gc={m.geofence_classification} />
      </section>

      <section className="card" style={{ marginTop: 16 }} aria-labelledby="bench-h">
        <h2 id="bench-h">
          {T.benchTitle} <span className="tag-synthetic">{t.common.synthetic}</span>
        </h2>
        <p className="subtitle">{T.benchSubtitle}</p>
        <BenchmarkChart runs={m.benchmarks} />
      </section>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <section className="card" aria-labelledby="storage-h">
          <h2 id="storage-h">{T.storageTitle}</h2>
          <p className="subtitle">{T.storageSubtitle}</p>
          <StorageMeter s={m.storage} />
        </section>
        <section className="card" aria-labelledby="quality-h">
          <h2 id="quality-h">{T.qualityTitle}</h2>
          <div className="table-scroll">
            <table className="data">
              <tbody>
                {m.error_by_source.map((s) => (
                  <tr key={s.source}>
                    <td>{T.ingestLatency(SOURCE_LABEL[s.source])}</td>
                    <td>
                      P50 {seconds(s.ingest_latency_p50_s)} · P95 {seconds(s.ingest_latency_p95_s)}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>{T.sourceDistance}</td>
                  <td>{T.overPairs(distance(m.source_comparison.distance_median_m), m.source_comparison.pairs)}</td>
                </tr>
                <tr>
                  <td>{T.events}</td>
                  <td>
                    {Object.entries(m.events)
                      .map(([k, v]) => `${T.eventName(k)}: ${v}`)
                      .join(" · ") || t.common.none}
                  </td>
                </tr>
                <tr>
                  <td>{T.spatialRes}</td>
                  <td>{T.gridRes(m.privacy.grid_resolution_deg, distance(m.privacy.grid_resolution_lat_m))}</td>
                </tr>
                <tr>
                  <td>{T.distanceRes}</td>
                  <td>{distance(m.privacy.distance_resolution_m)}</td>
                </tr>
                <tr>
                  <td>{T.timeRes}</td>
                  <td>{m.privacy.time_resolution}</td>
                </tr>
                <tr>
                  <td>{T.ipStored}</td>
                  <td>{T.nothing}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}

/** Fixed 1200x750 layout captured by the daily snapshot workflow. */
function PreviewFrame({
  ready,
  live,
  generatedAt,
  header,
  tiles,
  map,
  side,
}: {
  ready: boolean;
  live: boolean;
  generatedAt: string;
  header: React.ReactNode;
  tiles: React.ReactNode;
  map: React.ReactNode;
  side: React.ReactNode;
}) {
  return (
    <div className="preview-frame" data-ready={ready ? "true" : "false"} data-live={live ? "true" : "false"}>
      {header}
      {tiles}
      <div className="preview-body">
        <section className="card preview-map">{map}</section>
        <section className="card">{side}</section>
      </div>
      <div className="preview-watermark">
        Snapshot generated at {utc(new Date().toISOString())} · data {utc(generatedAt)} · gis.dennisleehappy.org · uses IP2Location LITE (ip2location.com), CC BY-SA 4.0
      </div>
    </div>
  );
}
