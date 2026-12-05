import { confusionBySource, type GeofenceClassification, type Source } from "@/lib/api";
import { SOURCE_LABEL, distance, pct } from "@/lib/format";

/**
 * Geofence decisions from IP estimates vs the reference location (ground truth),
 * evaluated over a grid of geofence centres and radii (see the design note).
 */
export function ConfusionTable({ gc }: { gc: GeofenceClassification }) {
  const entries = confusionBySource(gc);
  if (entries.length === 0) return <p className="muted small">No classified observations in this window.</p>;
  const radii = gc.design.radii_m;

  return (
    <div>
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr>
              <th>Source</th>
              <th>Radius</th>
              <th>Accuracy</th>
              <th>Precision</th>
              <th>Recall</th>
              <th>TP</th>
              <th>FP</th>
              <th>TN</th>
              <th>FN</th>
            </tr>
          </thead>
          <tbody>
            {entries.flatMap(([source, byRadius]) =>
              radii.map((r) => {
                const c = byRadius[String(r)];
                if (!c) return null;
                const name = source === "all_sources" ? "All sources" : SOURCE_LABEL[source as Source] ?? source;
                return (
                  <tr key={`${source}-${r}`}>
                    <td>{name}</td>
                    <td>{distance(r)}</td>
                    <td>{pct(c.accuracy, 1)}</td>
                    <td>{pct(c.precision, 1)}</td>
                    <td>{pct(c.recall, 1)}</td>
                    <td>{c.tp}</td>
                    <td>{c.fp}</td>
                    <td>{c.tn}</td>
                    <td>{c.fn}</td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Each observation is tested against {gc.design.center_offsets_m.length * gc.design.bearings_deg.length - (gc.design.bearings_deg.length - 1)}{" "}
        geofence centres placed {gc.design.center_offsets_m.map((o) => distance(o)).join(", ")} from the reference
        location; “inside” for the reference location is the ground truth.
      </p>
    </div>
  );
}
