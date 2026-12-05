"use client";

import { useT } from "@/lib/i18n";
import type { StorageStatus } from "@/lib/api";
import { bytes, pct, utc } from "@/lib/format";

/** Database usage against the Free-plan budget, with the purge water marks. */
export function StorageMeter({ s }: { s: StorageStatus }) {
  const t = useT();
  const S = t.storage;
  const ratio = Math.min(1, Math.max(0, s.used_ratio));
  const status =
    ratio >= s.high_water
      ? { color: "var(--critical)", icon: "▲", label: S.purging }
      : ratio >= 0.6
        ? { color: "var(--warning)", icon: "!", label: S.approaching }
        : { color: "var(--good)", icon: "✓", label: S.healthy };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <span style={{ fontSize: 22, fontWeight: 620 }}>{pct(ratio, 1)}</span>
        <span className="badge">
          <span aria-hidden="true" style={{ color: status.color }}>
            {status.icon}
          </span>
          {status.label}
        </span>
      </div>
      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
        aria-label={S.meter}
        style={{ position: "relative", height: 10, borderRadius: 5, background: "var(--grid)", margin: "10px 0 4px" }}
      >
        <div style={{ width: `${ratio * 100}%`, height: "100%", borderRadius: 5, background: status.color }} />
        {[s.low_water, s.high_water].map((w) => (
          <div
            key={w}
            title={S.waterMark(pct(w))}
            style={{ position: "absolute", left: `${w * 100}%`, top: -3, width: 2, height: 16, background: "var(--text-2)" }}
          />
        ))}
      </div>
      <div className="muted small" style={{ display: "flex", justifyContent: "space-between" }}>
        <span>
          {S.of(bytes(s.effective_used_bytes), bytes(s.budget_bytes))}
        </span>
        <span>
          {S.purgeAt(pct(s.high_water), pct(s.low_water))}
        </span>
      </div>
      <p className="muted small" style={{ margin: "8px 0 0" }}>
        {S.note(utc(s.oldest_raw_observation), s.last_purge ? utc(s.last_purge) : t.common.never, s.method)}
      </p>
    </div>
  );
}
