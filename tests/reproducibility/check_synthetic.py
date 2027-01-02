"""Reproducibility check: the notebooks must recover the synthetic ground truth.

    cd research && uv run python synthetic.py --out data/synthetic
    uv run python run_notebooks.py --data data/synthetic --out <tmp>
    uv run python ../tests/reproducibility/check_synthetic.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

RESEARCH = Path(__file__).resolve().parents[2] / "research"
failures: list[str] = []


def check(cond: bool, msg: str) -> None:
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        failures.append(msg)


truth = json.loads((RESEARCH / "data" / "synthetic" / "truth.json").read_text())
err = json.loads((RESEARCH / "output" / "geolocation_error.synthetic.json").read_text())
geo = json.loads((RESEARCH / "output" / "geofence_analysis.synthetic.json").read_text())
bench = json.loads((RESEARCH / "output" / "spatial_index_benchmark.synthetic.json").read_text())

check(err["synthetic"] and geo["synthetic"] and bench["synthetic"], "outputs are marked synthetic")

for s in err["error_stats"]:
    t = truth["sources"][s["source"]]
    # Every IP lease is one independent run (a short lease can vanish in the outage).
    check(truth["n_leases"] - 3 <= s["runs"] <= truth["n_leases"], f"{s['source']}: {s['runs']} runs ~ {truth['n_leases']} leases")
    rel = abs(s["median_m"] - t["lognormal_median_m"]) / t["lognormal_median_m"]
    check(rel < 0.25, f"{s['source']}: median {s['median_m']:.0f} m within 25% of true {t['lognormal_median_m']:.0f} m")
    lo, hi = s["median_ci_m"]
    check(lo <= t["lease_median_error_m"] * 1.15 and hi >= t["lease_median_error_m"] * 0.85,
          f"{s['source']}: median CI [{lo:.0f}, {hi:.0f}] is consistent with the lease median {t['lease_median_error_m']:.0f} m")

check(err["comparison"].get("p_value", 1) < 0.05, "providers with different true medians are distinguished (p < 0.05)")
check(err["coverage"]["ip:ip2location-lite"] is None, "no coverage is computed for a provider without an accuracy radius")
cov = err["coverage"]["ip:maxmind-geolite2"]["observations"]["share"]
check(0 < cov <= 1, f"MaxMind coverage {cov:.2f} is a proportion")
check(err["geodesic_max_difference_mm"] < 1, "geodesic check agrees to < 1 mm")
for s, q in err["quality"].items():
    check(0.9 < q["completeness"] <= 1.0, f"{s}: completeness {q['completeness']:.3f} reflects the 2% drop rate and outage")

n_obs = {s["source"]: s["n"] for s in err["error_stats"]}
for row in geo["confusion"]:
    if row["source"] == "All sources":
        continue
    key = next(k for k in n_obs if row["source"].lower().startswith(k.split(":")[1][:5]))
    total = row["tp"] + row["fp"] + row["tn"] + row["fn"]
    check(total == 17 * n_obs[key], f"{row['source']} {row['radius_km']} km: 17 centres x {n_obs[key]} observations")

check(bench["plans_ok"], "benchmark plans used the intended scans")
for sl in bench["slopes"]:
    if sl["method"] == "sequential scan":
        check(0.8 <= sl["slope"] <= 1.2, f"sequential scan scales ~linearly at {sl['radius_km']} km (slope {sl['slope']:.2f})")

print(f"\n{len(failures)} failure(s)")
sys.exit(1 if failures else 0)
