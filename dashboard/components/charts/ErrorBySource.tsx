"use client";

import type { ErrorStats } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { SOURCE_LABEL, distance, pct, sourceColor } from "@/lib/format";
import { Tooltip, useTooltip } from "./Tooltip";

const W = 440;
const ROW = 46;
const LEFT = 120;
const RIGHT = 56;

/** Median error as a bar with the P95 as a whisker, one row per source. */
export function ErrorBySource({ stats }: { stats: ErrorStats[] }) {
  const { tip, show, hide } = useTooltip();
  const t = useT();
  const E = t.errorChart;
  const rows = stats.filter((s) => s.median_m != null);
  if (rows.length === 0) return <p className="muted small">{E.empty}</p>;

  const H = rows.length * ROW + 28;
  const max = niceMax(Math.max(...rows.map((r) => r.p95_m ?? r.median_m ?? 0)));
  const x = (v: number) => LEFT + (v / max) * (W - LEFT - RIGHT);
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];

  return (
    <div className="chart chart-narrow">
      <div className="legend" aria-hidden="true">
        {rows.map((r) => (
          <span key={r.source}>
            <span className="key" style={{ background: sourceColor(r.source) }} />
            {SOURCE_LABEL[r.source]}
          </span>
        ))}
        <span>{E.key}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={E.label}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={4} y2={H - 22} stroke="var(--grid)" strokeWidth={1} />
            <text x={x(t)} y={H - 6} textAnchor="middle">
              {distance(t)}
            </text>
          </g>
        ))}
        <line x1={LEFT} x2={LEFT} y1={4} y2={H - 22} stroke="var(--axis)" strokeWidth={1} />
        {rows.map((r, i) => {
          const cy = 8 + i * ROW + ROW / 2;
          const med = r.median_m ?? 0;
          const p95 = r.p95_m ?? med;
          return (
            <g
              key={r.source}
              onMouseEnter={() =>
                show({
                  x: x(p95),
                  y: cy - 10,
                  content: (
                    <>
                      <strong>{SOURCE_LABEL[r.source]}</strong>
                      <br />
                      {E.tipMedian} {distance(r.median_m)} · {E.tipMean} {distance(r.mean_m)}
                      <br />
                      P95 {distance(r.p95_m)} · σ {distance(r.std_m)} · n = {r.n_with_reference}
                    </>
                  ),
                })
              }
              onMouseLeave={hide}
            >
              <rect x={0} y={cy - ROW / 2} width={W} height={ROW} fill="transparent" />
              <text x={LEFT - 10} y={cy + 4} textAnchor="end" className="label-strong">
                {SOURCE_LABEL[r.source].split(" ")[0]}
              </text>
              <line x1={x(med)} x2={x(p95)} y1={cy} y2={cy} stroke={sourceColor(r.source)} strokeWidth={2} />
              <line x1={x(p95)} x2={x(p95)} y1={cy - 6} y2={cy + 6} stroke={sourceColor(r.source)} strokeWidth={2} />
              <rect
                x={LEFT}
                y={cy - 7}
                width={Math.max(2, x(med) - LEFT)}
                height={14}
                rx={4}
                fill={sourceColor(r.source)}
              />
              <text x={x(p95) + 8} y={cy + 4}>
                {distance(med)}
              </text>
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} width={W} height={H} />
      <details className="data-table">
        <summary>{t.common.showTable}</summary>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th>{t.common.source}</th>
                <th>n</th>
                <th>{t.common.median}</th>
                <th>{t.common.mean}</th>
                <th>P95</th>
                <th>σ</th>
                <th>{E.within}</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((r) => (
                <tr key={r.source}>
                  <td>{SOURCE_LABEL[r.source]}</td>
                  <td>{r.n_with_reference}</td>
                  <td>{distance(r.median_m)}</td>
                  <td>{distance(r.mean_m)}</td>
                  <td>{distance(r.p95_m)}</td>
                  <td>{distance(r.std_m)}</td>
                  <td>{r.accuracy_coverage == null ? E.noRadius : pct(r.accuracy_coverage)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** Rounds an axis maximum up to 1, 2 or 5 × 10^k. */
export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
