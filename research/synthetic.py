"""Synthetic dataset with known ground truth (fixed seed).

    uv run python synthetic.py --out data/synthetic

Same files and schema as the live export, so every notebook runs on either.
CI runs the notebooks on this dataset and checks that they recover the known
parameters written to truth.json.

Model: the device's public IP changes from time to time (leases with an
exponential duration). While an IP is held, a provider returns the same
estimate, so consecutive observations are not independent. Each lease draws a
radial error from a log-normal distribution and a uniform random bearing.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

SEED = 20261205
DAYS = 30
SLOT_S = 300
LEASE_MEAN_H = 12
DROP_RATE = 0.02
OUTAGE = (timedelta(days=11, hours=3), timedelta(hours=6))  # offset from start, duration

SOURCES = {
    # median error (m), log-normal sigma, claimed accuracy radii (m) or None
    "ip:maxmind-geolite2": {"median_m": 3000.0, "sigma": 0.6, "accuracy": [5000.0, 10000.0]},
    "ip:ip2location-lite": {"median_m": 8000.0, "sigma": 0.7, "accuracy": None},
}
RADII = [2000, 5000, 10000]
OFFSETS = [0, 3000, 7000, 15000, 30000]
BEARINGS = [0, 90, 180, 270]


def centres() -> list[tuple[float, float]]:
    out = [(0.0, 0.0)]
    for off in OFFSETS[1:]:
        for b in BEARINGS:
            a = np.deg2rad(b)
            out.append((off * np.sin(a), off * np.cos(a)))
    return out


def confusion(est_xy: np.ndarray) -> dict:
    """Server design: truth = reference (origin) inside, prediction = estimate inside."""
    res = {}
    for r in RADII:
        tp = fp = tn = fn = 0
        for cx, cy in centres():
            truth = np.hypot(cx, cy) <= r
            pred = np.hypot(est_xy[:, 0] - cx, est_xy[:, 1] - cy) <= r
            if truth:
                tp += int(pred.sum())
                fn += int((~pred).sum())
            else:
                fp += int(pred.sum())
                tn += int((~pred).sum())
        n = tp + fp + tn + fn
        res[str(r)] = {
            "tp": tp, "fp": fp, "tn": tn, "fn": fn,
            "accuracy": round((tp + tn) / n, 4) if n else None,
            "precision": round(tp / (tp + fp), 4) if tp + fp else None,
            "recall": round(tp / (tp + fn), 4) if tp + fn else None,
        }
    return res


def generate(out: Path) -> None:
    rng = np.random.default_rng(SEED)
    start = datetime(2026, 11, 1, tzinfo=UTC)
    slots = pd.date_range(start, start + timedelta(days=DAYS), freq=f"{SLOT_S}s", inclusive="left")
    t_s = (slots - slots[0]).total_seconds().to_numpy()

    # IP leases shared by both providers (the IP is the same for both).
    bounds = [0.0]
    while bounds[-1] < t_s[-1]:
        bounds.append(bounds[-1] + rng.exponential(LEASE_MEAN_H * 3600))
    lease = np.searchsorted(bounds, t_s, side="right") - 1
    n_leases = int(lease.max()) + 1

    keep = rng.random(len(slots)) >= DROP_RATE
    o0, od = OUTAGE
    in_outage = (t_s >= o0.total_seconds()) & (t_s < (o0 + od).total_seconds())

    rows, classification, truth_sources = [], {"design": {"radii_m": RADII, "bearings_deg": BEARINGS, "center_offsets_m": OFFSETS}}, {}
    all_xy = []
    for src, p in SOURCES.items():
        err = p["median_m"] * np.exp(p["sigma"] * rng.standard_normal(n_leases))
        bearing = rng.uniform(0, 2 * np.pi, n_leases)
        acc = (
            rng.choice(p["accuracy"], size=n_leases, p=[0.7, 0.3])
            if p["accuracy"]
            else np.full(n_leases, np.nan)
        )
        mask = keep & ~in_outage
        e = err[lease][mask]
        xy = np.c_[e * np.sin(bearing[lease][mask]), e * np.cos(bearing[lease][mask])]
        all_xy.append(xy)
        classification[src] = confusion(xy)
        # Observations queued during the outage arrive late; the rest within seconds.
        latency = rng.exponential(2.0, mask.sum()) + 0.5
        rows.append(
            pd.DataFrame(
                {
                    "observed_bin": slots[mask],
                    "location_source": src,
                    "error_m": np.round(e / 100) * 100,
                    "accuracy_radius_m": acc[lease][mask],
                    "ingest_latency_s": np.round(latency),
                    "is_synthetic": True,
                }
            )
        )
        truth_sources[src] = {
            "lognormal_median_m": p["median_m"],
            "lognormal_sigma": p["sigma"],
            "lease_median_error_m": float(np.median(err)),
            "claims_accuracy": p["accuracy"] is not None,
        }
    classification["all_sources"] = confusion(np.vstack(all_xy))
    obs = pd.concat(rows).sort_values(["observed_bin", "location_source"]).reset_index(drop=True)

    obs["day"] = obs["observed_bin"].dt.date
    daily = (
        obs.groupby(["day", "location_source"])
        .agg(
            n=("error_m", "size"),
            err_mean_m=("error_m", "mean"),
            err_median_m=("error_m", "median"),
            err_p95_m=("error_m", lambda x: float(np.quantile(x, 0.95))),
            err_std_m=("error_m", "std"),
            ingest_latency_p50_s=("ingest_latency_s", "median"),
            ingest_latency_p95_s=("ingest_latency_s", lambda x: float(np.quantile(x, 0.95))),
        )
        .reset_index()
    )
    daily["expected_n"] = 86_400 // SLOT_S
    daily["n_with_reference"] = daily["n"]
    daily["accuracy_coverage"] = np.nan
    daily["is_synthetic"] = True
    obs = obs.drop(columns="day")

    # Benchmark model: seq scan linear in n, GiST ~ log n plus matched rows.
    bench = []
    for n in [10_000, 100_000, 500_000]:
        for r in [1000, 5000, 25_000]:
            matched = n * min(1.0, np.pi * r**2 / 36_000e6)
            seq = 0.00045 * n * rng.lognormal(0, 0.05)
            gist = (0.02 + 0.004 * np.log2(n) + 0.0009 * matched) * rng.lognormal(0, 0.05)
            bench.append(
                {
                    "run_at": start + timedelta(days=DAYS),
                    "n_points": n, "radius_m": float(r), "repeats": 15,
                    "gist_p50_ms": gist, "gist_p95_ms": gist * 1.3, "seq_p50_ms": seq, "seq_p95_ms": seq * 1.2,
                    "speedup_p50": seq / gist, "rows_matched_mean": matched,
                    "gist_plan_used_index": True, "seq_plan_used_seq_scan": True,
                    "index_bytes": int(n * 48), "table_bytes": int(n * 72), "is_synthetic": True,
                }
            )
    bench = pd.DataFrame(bench)

    # Geodesic check pairs with reference values from GeographicLib (Karney), so
    # the synthetic set passes the same checks without a database.
    from pyproj import Geod

    g = Geod(ellps="WGS84")
    pairs = [
        ("Taipei Main Station - Taipei 101", 121.5170, 25.0478, 121.5645, 25.0340),
        ("Taipei Main Station - Kaohsiung Station", 121.5170, 25.0478, 120.3025, 22.6394),
        ("Glasgow Central - Edinburgh Waverley", -4.2581, 55.8590, -3.1890, 55.9520),
        ("London King's Cross - Taipei Main Station", -0.1239, 51.5308, 121.5170, 25.0478),
    ]
    geodesic = pd.DataFrame(
        [(lbl, a, b, c, d, g.inv(a, b, c, d)[2]) for lbl, a, b, c, d in pairs],
        columns=["label", "lon1", "lat1", "lon2", "lat2", "distance_m"],
    )

    out.mkdir(parents=True, exist_ok=True)
    files = {"observations.parquet": obs, "daily_rollups.parquet": daily, "benchmarks.parquet": bench, "geodesic_check.parquet": geodesic}
    for name, df in files.items():
        df.to_parquet(out / name, index=False)
    (out / "geofence_classification.json").write_text(json.dumps(classification, indent=2) + "\n")
    truth = {
        "seed": SEED,
        "days": DAYS,
        "n_leases": n_leases,
        "drop_rate": DROP_RATE,
        "outage_hours": OUTAGE[1].total_seconds() / 3600,
        "sources": truth_sources,
    }
    (out / "truth.json").write_text(json.dumps(truth, indent=2) + "\n")
    names = [*files, "geofence_classification.json"]
    manifest = {
        "name": "synthetic",
        "device_alias": "synthetic",
        "synthetic": True,
        "exported_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "resolution": {"time": "5 min bins", "error": "rounded to 100 m", "coordinates": "not exported"},
        "rows": {n: len(df) for n, df in files.items()},
        "observed_from": obs["observed_bin"].min().isoformat(),
        "observed_to": obs["observed_bin"].max().isoformat(),
        "sha256": {n: hashlib.sha256((out / n).read_bytes()).hexdigest() for n in names},
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"synthetic: {len(obs)} observations, {n_leases} IP leases -> {out}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=Path(__file__).parent / "data" / "synthetic")
    generate(ap.parse_args().out)
