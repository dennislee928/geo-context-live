"use client";

import type { DailyRow, Source } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { SOURCE_LABEL, distance, pct, sourceColor } from "@/lib/format";
import { niceMax } from "./ErrorBySource";
import { Tooltip, useTooltip } from "./Tooltip";

const W = 440;
const H = 220;
const PAD = { left: 52, right: 96, top: 10, bottom: 26 };

/** Median error per UTC day and source, from the daily rollups (kept after raw data is purged). */
export function DailyErrorChart({ rows }: { rows: DailyRow[] }) {
  const { tip, show, hide } = useTooltip();
  const t = useT();
  const D = t.dailyChart;
  const days = [...new Set(rows.map((r) => r.day))].sort();
  const sources = [...new Set(rows.map((r) => r.source))] as Source[];

  if (days.length < 2) {
    return (
      <p className="muted small">{D.tooFew(days.length)}</p>
    );
  }

  const max = niceMax(Math.max(...rows.map((r) => r.median_m ?? 0)));
  const x = (i: number) => PAD.left + (i / (days.length - 1)) * (W - PAD.left - PAD.right);
  const y = (v: number) => H - PAD.bottom - (v / max) * (H - PAD.top - PAD.bottom);
  const byKey = new Map(rows.map((r) => [`${r.source}|${r.day}`, r]));
  const yTicks = [0, max / 2, max];
  const xLabelEvery = Math.ceil(days.length / 6);

  return (
    <div className="chart chart-narrow">
      <div className="legend" aria-hidden="true">
        {sources.map((s) => (
          <span key={s}>
            <span className="key" style={{ background: sourceColor(s) }} />
            {SOURCE_LABEL[s]}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={D.label}
        onMouseLeave={hide}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          const i = Math.round(((px - PAD.left) / (W - PAD.left - PAD.right)) * (days.length - 1));
          if (i < 0 || i >= days.length) return hide();
          const day = days[i];
          show({
            x: x(i),
            y: PAD.top + 10,
            content: (
              <>
                <strong>{day}</strong>
                {sources.map((s) => {
                  const r = byKey.get(`${s}|${day}`);
                  return (
                    <div key={s}>
                      {SOURCE_LABEL[s]}: {t.errorChart.tipMedian} {distance(r?.median_m)} · {r ? D.tipReports(r.n, r.expected_n) : D.noData}
                    </div>
                  );
                })}
              </>
            ),
          });
        }}
      >
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end">
              {distance(t)}
            </text>
          </g>
        ))}
        {days.map((d, i) =>
          i % xLabelEvery === 0 || i === days.length - 1 ? (
            <text key={d} x={x(i)} y={H - 8} textAnchor="middle">
              {d.slice(5)}
            </text>
          ) : null,
        )}
        {tip && <line x1={tip.x} x2={tip.x} y1={PAD.top} y2={H - PAD.bottom} stroke="var(--axis)" />}
        {sources.map((s) => {
          const pts = days
            .map((d, i) => [i, byKey.get(`${s}|${d}`)?.median_m] as const)
            .filter((p): p is readonly [number, number] => p[1] != null);
          const last = pts[pts.length - 1];
          return (
            <g key={s}>
              <polyline
                points={pts.map(([i, v]) => `${x(i)},${y(v)}`).join(" ")}
                fill="none"
                stroke={sourceColor(s)}
                strokeWidth={2}
                strokeLinejoin="round"
              />
              {last && (
                <>
                  <circle cx={x(last[0])} cy={y(last[1])} r={4} fill={sourceColor(s)} stroke="var(--surface)" strokeWidth={2} />
                  <text x={x(last[0]) + 8} y={y(last[1]) + 4} className="label-strong">
                    {SOURCE_LABEL[s].split(" ")[0]}
                  </text>
                </>
              )}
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
                <th>{D.day}</th>
                <th>{t.common.source}</th>
                <th>{D.reports}</th>
                <th>{D.completeness}</th>
                <th>{t.common.median}</th>
                <th>P95</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.source}|${r.day}`}>
                  <td>{r.day}</td>
                  <td>{SOURCE_LABEL[r.source]}</td>
                  <td>
                    {r.n}/{r.expected_n}
                  </td>
                  <td>{pct(r.expected_n ? r.n / r.expected_n : null)}</td>
                  <td>{distance(r.median_m)}</td>
                  <td>{distance(r.p95_m)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
