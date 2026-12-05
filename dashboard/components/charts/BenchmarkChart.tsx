"use client";

import type { Benchmark } from "@/lib/api";
import { bytes, count, distance, ms } from "@/lib/format";
import { Tooltip, useTooltip } from "./Tooltip";

const PANEL_W = 300;
const H = 240;
const PAD = { left: 44, right: 8, top: 22, bottom: 34 };

/**
 * GiST index scan vs sequential scan, P50 latency on a log scale.
 * Small multiples: one panel per query radius, bars per table size.
 * GiST is the highlighted series; the sequential scan is the muted baseline.
 */
export function BenchmarkChart({ runs }: { runs: Benchmark[] }) {
  const { tip, show, hide } = useTooltip();
  if (runs.length === 0) return <p className="muted small">No benchmark has been run yet.</p>;

  const radii = [...new Set(runs.map((r) => r.params.radius_m))].sort((a, b) => a - b);
  const sizes = [...new Set(runs.map((r) => r.params.n_points))].sort((a, b) => a - b);
  const W = PANEL_W * radii.length;
  const all = runs.flatMap((r) => [r.metrics.gist.p50_ms, r.metrics.seqscan.p50_ms]);
  const lo = 10 ** Math.floor(Math.log10(Math.min(...all)));
  const hi = 10 ** Math.ceil(Math.log10(Math.max(...all)));
  const plotH = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH - ((Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))) * plotH;
  const decades: number[] = [];
  for (let d = lo; d <= hi; d *= 10) decades.push(d);
  const find = (n: number, r: number) => runs.find((b) => b.params.n_points === n && b.params.radius_m === r);
  const best = runs.reduce((a, b) => ((b.metrics.speedup_p50 ?? 0) > (a.metrics.speedup_p50 ?? 0) ? b : a));

  return (
    <div className="chart">
      <div className="legend" aria-hidden="true">
        <span>
          <span className="key" style={{ background: "var(--series-3)" }} />
          GiST index (ST_DWithin)
        </span>
        <span>
          <span className="key" style={{ background: "var(--muted-mark)" }} />
          Sequential scan
        </span>
        <span>P50 of repeated queries · log scale</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Query latency, GiST index versus sequential scan, by table size and radius">
        {radii.map((r, pi) => {
          const x0 = pi * PANEL_W;
          const plotW = PANEL_W - PAD.left - PAD.right;
          const groupW = plotW / sizes.length;
          const barW = Math.min(18, (groupW - 10) / 2);
          return (
            <g key={r}>
              <text x={x0 + PAD.left + plotW / 2} y={12} textAnchor="middle" className="label-strong">
                radius {distance(r)}
              </text>
              {decades.map((d) => (
                <g key={d}>
                  <line x1={x0 + PAD.left} x2={x0 + PANEL_W - PAD.right} y1={y(d)} y2={y(d)} stroke="var(--grid)" />
                  {pi === 0 && (
                    <text x={x0 + PAD.left - 6} y={y(d) + 4} textAnchor="end">
                      {ms(d)}
                    </text>
                  )}
                </g>
              ))}
              <line x1={x0 + PAD.left} x2={x0 + PANEL_W - PAD.right} y1={y(lo)} y2={y(lo)} stroke="var(--axis)" />
              {sizes.map((n, si) => {
                const b = find(n, r);
                const gx = x0 + PAD.left + si * groupW + groupW / 2;
                if (!b) return null;
                const bars = [
                  { v: b.metrics.gist.p50_ms, fill: "var(--series-3)", dx: -barW - 1 },
                  { v: b.metrics.seqscan.p50_ms, fill: "var(--muted-mark)", dx: 1 },
                ];
                return (
                  <g
                    key={n}
                    onMouseEnter={() =>
                      show({
                        x: gx,
                        y: y(b.metrics.seqscan.p50_ms),
                        content: (
                          <>
                            <strong>
                              {count(n)} points · radius {distance(r)}
                            </strong>
                            <br />
                            GiST {ms(b.metrics.gist.p50_ms)} (P95 {ms(b.metrics.gist.p95_ms)})
                            <br />
                            Seq scan {ms(b.metrics.seqscan.p50_ms)} (P95 {ms(b.metrics.seqscan.p95_ms)})
                            <br />
                            {Math.round(b.metrics.speedup_p50 ?? 0).toLocaleString("en-GB")}× faster · {Math.round(b.metrics.rows_matched_mean)} rows matched
                          </>
                        ),
                      })
                    }
                    onMouseLeave={hide}
                  >
                    <rect x={gx - groupW / 2} y={PAD.top} width={groupW} height={plotH} fill="transparent" />
                    {bars.map((bar) => (
                      <rect
                        key={bar.fill}
                        x={gx + bar.dx}
                        y={y(bar.v)}
                        width={barW}
                        height={Math.max(1, y(lo) - y(bar.v))}
                        rx={3}
                        fill={bar.fill}
                      />
                    ))}
                    <text x={gx} y={H - 18} textAnchor="middle">
                      {count(n)}
                    </text>
                    <text x={gx} y={H - 4} textAnchor="middle" className="label-strong">
                      {Math.round(b.metrics.speedup_p50 ?? 0)}×
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} width={W} height={H} />
      <p className="muted small">
        Largest speed-up: {Math.round(best.metrics.speedup_p50 ?? 0).toLocaleString("en-GB")}× ({count(best.params.n_points)} points, radius{" "}
        {distance(best.params.radius_m)}). Bottom row: points in table, then speed-up. Synthetic points across Taiwan; each
        run is re-planned with index scans disabled for the baseline.
      </p>
      <details className="data-table">
        <summary>Show as table</summary>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th>Points</th>
                <th>Radius</th>
                <th>GiST P50</th>
                <th>GiST P95</th>
                <th>Seq P50</th>
                <th>Seq P95</th>
                <th>Speed-up</th>
                <th>Index size</th>
                <th>Run (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((b) => (
                <tr key={`${b.params.n_points}-${b.params.radius_m}`}>
                  <td>{count(b.params.n_points)}</td>
                  <td>{distance(b.params.radius_m)}</td>
                  <td>{ms(b.metrics.gist.p50_ms)}</td>
                  <td>{ms(b.metrics.gist.p95_ms)}</td>
                  <td>{ms(b.metrics.seqscan.p50_ms)}</td>
                  <td>{ms(b.metrics.seqscan.p95_ms)}</td>
                  <td>{Math.round(b.metrics.speedup_p50 ?? 0).toLocaleString("en-GB")}×</td>
                  <td>{bytes(b.metrics.index_bytes)}</td>
                  <td>{b.run_at.slice(0, 16).replace("T", " ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
