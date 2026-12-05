import { RADII, type SourceStatus } from "@/lib/api";
import { SOURCE_LABEL, km, sourceColor } from "@/lib/format";

const SIZE = 300;
const C = SIZE / 2;
// Fixed, illustrative bearings: the real direction is never published.
const BEARING: Record<string, number> = { "ip:maxmind-geolite2": -40, "ip:ipapi": 40, reference: 160, gnss: 200 };

/**
 * Schematic geofence view centred on the (private) reference location.
 * Only distances are real; bearings are illustrative so the reference point
 * cannot be recovered by combining this view with the map.
 */
export function GeofenceSchematic({ sources, radiusM }: { sources: SourceStatus[]; radiusM: number }) {
  const maxKm = Math.max(10, ...sources.map((s) => (s.distance_km ?? 0) + (s.accuracy_radius_m ?? 0) / 1000)) * 1.08;
  const scale = (C - 8) / maxKm;

  return (
    <div className="chart">
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="img"
        aria-label={`Schematic: distances of the latest estimates from the reference location, with the ${radiusM / 1000} km geofence highlighted`}
        style={{ maxWidth: 340, margin: "0 auto" }}
      >
        {RADII.map((r) => {
          const active = r === radiusM;
          return (
            <g key={r}>
              <circle
                cx={C}
                cy={C}
                r={(r / 1000) * scale}
                fill={active ? "var(--accent)" : "none"}
                fillOpacity={active ? 0.08 : 0}
                stroke={active ? "var(--accent)" : "var(--axis)"}
                strokeWidth={active ? 2 : 1}
              />
              <text x={C} y={C + (r / 1000) * scale + 13} textAnchor="middle" className={active ? "label-strong" : undefined}>
                {r / 1000} km
              </text>
            </g>
          );
        })}
        <circle cx={C} cy={C} r={4} fill="var(--text)" />
        <text x={C + 8} y={C + 4}>
          reference
        </text>
        {sources.map((s) => {
          if (s.distance_km == null) return null;
          const a = ((BEARING[s.source] ?? 0) - 90) * (Math.PI / 180);
          const x = C + Math.cos(a) * s.distance_km * scale;
          const y = C + Math.sin(a) * s.distance_km * scale;
          const rr = s.accuracy_radius_m != null ? (s.accuracy_radius_m / 1000) * scale : null;
          return (
            <g key={s.source}>
              {rr != null ? (
                <circle cx={x} cy={y} r={rr} fill={sourceColor(s.source)} fillOpacity={0.1} stroke={sourceColor(s.source)} strokeWidth={1.5} />
              ) : (
                <circle cx={x} cy={y} r={14} fill="none" stroke={sourceColor(s.source)} strokeWidth={1.5} strokeDasharray="3 3" />
              )}
              <circle cx={x} cy={y} r={5} fill={sourceColor(s.source)} stroke="var(--surface)" strokeWidth={2} />
              <text x={x} y={y - (rr ?? 14) - 4} textAnchor="middle" className="label-strong">
                {SOURCE_LABEL[s.source].split(" ")[0]} {km(s.distance_km)}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="muted small">
        Distances are computed by PostGIS (<code>ST_Distance</code> on geography) and rounded to 0.1 km. Directions are
        illustrative: the reference location is never published. A dashed ring means the provider gave no accuracy
        radius.
      </p>
    </div>
  );
}
