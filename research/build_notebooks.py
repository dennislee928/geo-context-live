"""Builds the three analysis notebooks from the cell sources below.

    uv run python build_notebooks.py          # write *.ipynb (no outputs)
    uv run python run_notebooks.py            # execute them against a dataset

The notebooks are generated so that their code is reviewable as ordinary
Python in this file; the executed .ipynb files carry the outputs.
"""

from __future__ import annotations

from pathlib import Path

import nbformat as nbf

HERE = Path(__file__).parent

SETUP = """\
import json
import warnings

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from scipy import stats

import common as c

warnings.filterwarnings("ignore", category=RuntimeWarning)
c.style()
ds = c.load()
obs = ds.observations
print(f"dataset: {ds.name} ({'SYNTHETIC' if ds.synthetic else 'measured'}), exported {ds.manifest['exported_at']}")
print(f"observations: {len(obs)} from {ds.manifest['observed_from']} to {ds.manifest['observed_to']}")
"""

RUNS = """\
# Consecutive identical answers from one provider come from one public IP address
# (one "lease"), so they are one independent sample repeated, not many.
def runs_of(df: pd.DataFrame) -> pd.DataFrame:
    df = df.sort_values("observed_bin")
    # fillna: a missing radius must compare equal to itself (NaN != NaN).
    key = df["error_m"].astype(str) + "|" + df["accuracy_radius_m"].fillna(-1).astype(str)
    run_id = (key != key.shift()).cumsum()
    return (
        df.assign(run=run_id)
        .groupby("run")
        .agg(start=("observed_bin", "min"), end=("observed_bin", "max"), n=("error_m", "size"),
             error_m=("error_m", "first"), accuracy_radius_m=("accuracy_radius_m", "first"))
        .reset_index(drop=True)
    )

runs = {s: runs_of(g) for s, g in obs.groupby("location_source")}
"""


def geolocation_error() -> nbf.NotebookNode:
    nb = nbf.v4.new_notebook()
    md, code = nbf.v4.new_markdown_cell, nbf.v4.new_code_cell
    nb.cells = [
        md(
            "# IP geolocation error\n\n"
            "**Questions.** (1) How far are IP-derived estimates from the reference location, per provider, "
            "and how stable is that error over time? (2) Is MaxMind's claimed accuracy radius trustworthy?\n\n"
            "**Data.** The de-identified export (`research/data/<dataset>`): 5-minute bins, errors rounded to "
            "100 m, no coordinates. The error is `ST_Distance(estimate, reference)` on the WGS 84 spheroid, "
            "computed in PostGIS. The reference is a public landmark proxy, not the device's exact position "
            "(see `docs/METHODOLOGY.md`). Set `GEOCONTEXT_DATA` to choose the dataset."
        ),
        code(SETUP),
        md(
            "## Independent samples\n\n"
            "A provider returns the same estimate for as long as the public IP address stays the same. "
            "Treating every 5-minute report as independent would overstate the evidence, so statistics below "
            "use **runs** of identical answers as the unit of resampling (a cluster bootstrap), and tests use "
            "one value per run."
        ),
        code(
            RUNS
            + """
summary_rows = []
for s, r in runs.items():
    summary_rows.append({"source": c.SOURCE_LABEL.get(s, s), "observations": int(r["n"].sum()),
                         "independent runs": len(r), "first": r["start"].min(), "last": r["end"].max()})
pd.DataFrame(summary_rows)
"""
        ),
        md("## Error distribution\n\nObservation-weighted statistics, with 95% cluster-bootstrap intervals (resampling runs)."),
        code(
            """\
def weighted_quantile(values, weights, q):
    order = np.argsort(values)
    v, w = np.asarray(values)[order], np.asarray(weights)[order]
    cw = np.cumsum(w) / w.sum()
    return float(v[np.searchsorted(cw, q)])

def cluster_ci(r, q, n_boot=2000, seed=7):
    if len(r) < 2:
        return (np.nan, np.nan)
    rng = np.random.default_rng(seed)
    e, w = r["error_m"].to_numpy(), r["n"].to_numpy()
    idx = rng.integers(0, len(r), size=(n_boot, len(r)))
    boots = [weighted_quantile(e[i], w[i], q) for i in idx]
    return tuple(np.quantile(boots, [0.025, 0.975]))

rows = []
for s, r in runs.items():
    e = obs.loc[obs.location_source == s, "error_m"]
    med_ci, p95_ci = cluster_ci(r, 0.5), cluster_ci(r, 0.95)
    rows.append({"source": s, "n": len(e), "runs": len(r), "mean_m": e.mean(), "median_m": e.median(),
                 "median_ci_m": med_ci, "p95_m": c.p95(e), "p95_ci_m": p95_ci, "std_m": e.std(ddof=1),
                 "min_m": e.min(), "max_m": e.max()})
error_stats = pd.DataFrame(rows)
error_stats.assign(source=error_stats.source.map(c.SOURCE_LABEL)).round(0)
"""
        ),
        code(
            """\
fig, ax = plt.subplots(figsize=(7, 3.6))
for s, g in obs.groupby("location_source"):
    e = np.sort(g["error_m"].to_numpy()) / 1000
    y = np.arange(1, len(e) + 1) / len(e)
    med = np.median(e)
    # The median goes in the legend: two close medians cannot collide there.
    ax.step(e, y, where="post", color=c.SOURCE_COLOR[s], label=f"{c.SOURCE_LABEL[s]} (median {med:.1f} km)")
    ax.plot([med], [0.5], "o", color=c.SOURCE_COLOR[s], ms=7, mec="white", mew=2)
ax.axhline(0.5, color=c.GRID, lw=1, zorder=0)
ax.set_xlabel("error to reference (km)")
ax.set_ylabel("share of observations")
ax.set_ylim(0, 1.02)
ax.set_xlim(left=0)
ax.set_title("Empirical CDF of location error")
ax.legend(loc="lower right")
c.save(fig, "error_ecdf", ds)
plt.show()
"""
        ),
        md("## Stability over time\n\nSteps mark changes of the estimate, usually a new public IP address or a provider database update."),
        code(
            """\
fig, ax = plt.subplots(figsize=(7, 3.2))
for s, g in obs.groupby("location_source"):
    ax.step(g["observed_bin"], g["error_m"] / 1000, where="post", color=c.SOURCE_COLOR[s], label=c.SOURCE_LABEL[s])
ax.set_ylabel("error (km)")
ax.set_ylim(bottom=0)
ax.set_title("Error per report (UTC)")
ax.legend(loc="upper left")
fig.autofmt_xdate()
c.save(fig, "error_timeseries", ds)
plt.show()
"""
        ),
        md("## Do the providers differ?\n\nMann–Whitney U on one error per run (independent samples). With fewer than three runs per provider there is no meaningful test, and the notebook says so."),
        code(
            """\
srcs = sorted(runs)
comparison = {"test": "Mann-Whitney U (two-sided), one value per run"}
if len(srcs) == 2 and all(len(runs[s]) >= 3 for s in srcs):
    a, b = runs[srcs[0]]["error_m"], runs[srcs[1]]["error_m"]
    u = stats.mannwhitneyu(a, b, alternative="two-sided")
    comparison.update({"u": float(u.statistic), "p_value": float(u.pvalue),
                       "n_runs": {s: len(runs[s]) for s in srcs}})
    print(f"U = {u.statistic:.1f}, p = {u.pvalue:.4f}")
else:
    comparison.update({"result": "not enough independent runs", "n_runs": {s: len(runs[s]) for s in srcs}})
    print("Not enough independent runs for a test:", comparison["n_runs"])
"""
        ),
        md("## Is the claimed accuracy radius trustworthy?\n\nShare of estimates whose error is within the radius the provider claimed (Wilson 95% interval). Reported per observation and per run; IP2Location LITE claims no radius."),
        code(
            """\
coverage = {}
for s, r in runs.items():
    g = obs[(obs.location_source == s) & obs.accuracy_radius_m.notna()]
    if g.empty:
        coverage[s] = None
        continue
    k, n = int((g.error_m <= g.accuracy_radius_m).sum()), len(g)
    rr = r[r.accuracy_radius_m.notna()]
    kr, nr = int((rr.error_m <= rr.accuracy_radius_m).sum()), len(rr)
    coverage[s] = {"observations": {"k": k, "n": n, "share": k / n, "ci": c.wilson_ci(k, n)},
                   "runs": {"k": kr, "n": nr, "share": kr / nr, "ci": c.wilson_ci(kr, nr)},
                   "claimed_radii_m": sorted(g.accuracy_radius_m.unique().tolist())}
    print(f"{c.SOURCE_LABEL[s]}: {k}/{n} observations within the claimed radius "
          f"({k / n:.0%}, 95% CI {coverage[s]['observations']['ci'][0]:.0%}-{coverage[s]['observations']['ci'][1]:.0%}); "
          f"{kr}/{nr} runs")
"""
        ),
        md("## Completeness and ingestion latency"),
        code(
            """\
quality = {}
for s, g in obs.groupby("location_source"):
    span = (g.observed_bin.max() - g.observed_bin.min()).total_seconds()
    expected = int(span // 300) + 1
    quality[s] = {"received": len(g), "expected": expected, "completeness": len(g) / expected,
                  "latency_p50_s": float(g.ingest_latency_s.median()), "latency_p95_s": c.p95(g.ingest_latency_s)}
pd.DataFrame(quality).T.rename(index=c.SOURCE_LABEL).round(3)
"""
        ),
        md(
            "## Check: PostGIS geodesic distance vs GeographicLib\n\n"
            "`ST_Distance` on geography is compared with an independent implementation of the geodesic on "
            "the WGS 84 ellipsoid (Karney's algorithm, via `pyproj.Geod`)."
        ),
        code(
            """\
from pyproj import Geod

geod = Geod(ellps="WGS84")
chk = ds.geodesic.copy()
chk["pyproj_m"] = [geod.inv(a, b, x, y)[2] for a, b, x, y in chk[["lon1", "lat1", "lon2", "lat2"]].to_numpy()]
chk["difference_mm"] = (chk["distance_m"] - chk["pyproj_m"]) * 1000
print(chk[["label", "distance_m", "pyproj_m", "difference_mm"]].round(3).to_string(index=False))
max_diff_mm = float(chk["difference_mm"].abs().max())
assert max_diff_mm < 10, "PostGIS and GeographicLib disagree by more than 1 cm"
"""
        ),
        code(
            """\
out = c.write_output("geolocation_error", ds, {
    "n_observations": len(obs),
    "error_stats": error_stats.to_dict(orient="records"),
    "comparison": comparison,
    "coverage": coverage,
    "quality": quality,
    "geodesic_max_difference_mm": max_diff_mm,
})
print("wrote", out.relative_to(c.REPO))
"""
        ),
    ]
    return nb


def geofence_analysis() -> nbf.NotebookNode:
    nb = nbf.v4.new_notebook()
    md, code = nbf.v4.new_markdown_cell, nbf.v4.new_code_cell
    nb.cells = [
        md(
            "# Geofencing under location uncertainty\n\n"
            "**Question.** How does IP geolocation error affect a simple spatial decision, *is the device "
            "inside this geofence?*, and does using the provider's uncertainty make the decision safer?\n\n"
            "Two designs:\n\n"
            "1. **Geofence centred on the reference.** The true answer is always *inside*, so the share of "
            "estimates inside a radius r is the recall of such a geofence. This needs only the error distance.\n"
            "2. **Server design.** PostGIS tests every estimate against 17 geofence centres (0–30 km from the "
            "reference, four bearings) at 2, 5 and 10 km, with the reference location's answer as the truth "
            "(`fn_spatial_metrics`, see `docs/METHODOLOGY.md`)."
        ),
        code(SETUP),
        md("## 1. Recall of a geofence centred on the true position"),
        code(
            """\
radii_km = np.linspace(0, 30, 301)
curve = {}
fig, ax = plt.subplots(figsize=(7, 3.6))
for s, g in obs.groupby("location_source"):
    e = g["error_m"].to_numpy() / 1000
    share = [(e <= r).mean() for r in radii_km]
    curve[s] = {str(r): float((e <= r / 1000).mean()) for r in (2000, 5000, 10000)}
    ax.plot(radii_km, share, color=c.SOURCE_COLOR[s], label=c.SOURCE_LABEL[s])
for r in (2, 5, 10):
    ax.axvline(r, color=c.GRID, lw=1, zorder=0)
    ax.text(r, 1.03, f"{r} km", ha="center", fontsize=9, color=c.TEXT_2)
ax.set_xlabel("geofence radius (km)")
ax.set_ylabel("share judged inside (recall)")
ax.set_ylim(0, 1.08)
ax.set_xlim(0, 30)
ax.set_title("Geofence centred on the reference: how often is the device found inside?")
ax.legend(loc="lower right")
c.save(fig, "geofence_recall", ds)
plt.show()
pd.DataFrame(curve).rename(columns=c.SOURCE_LABEL).rename(index=lambda r: f"{int(r) // 1000} km")
"""
        ),
        md(
            "## Uncertainty-aware decisions\n\n"
            "With d the estimate's distance to the geofence centre (here d = error) and r_a the claimed "
            "accuracy radius: **certainly inside** if d + r_a ≤ R, **certainly outside** if d − r_a ≥ R, "
            "otherwise **ambiguous**. Because the truth is *inside*, a *certainly outside* answer is a "
            "confident mistake. Only providers that claim a radius can be classified."
        ),
        code(
            """\
three_class = {}
for s, g in obs[obs.accuracy_radius_m.notna()].groupby("location_source"):
    d, a = g.error_m.to_numpy(), g.accuracy_radius_m.to_numpy()
    for R in (2000, 5000, 10000):
        ci, co = (d + a <= R).mean(), (d - a >= R).mean()
        point_in = (d <= R).mean()
        three_class.setdefault(s, {})[str(R)] = {
            "certainly_inside": float(ci), "ambiguous": float(1 - ci - co), "certainly_outside": float(co),
            "point_inside": float(point_in),
        }
tc = pd.concat({c.SOURCE_LABEL[s]: pd.DataFrame(v).T for s, v in three_class.items()}) if three_class else pd.DataFrame()
tc.round(3)
"""
        ),
        code(
            """\
if three_class:
    s0 = next(iter(three_class))
    v = three_class[s0]
    fig, ax = plt.subplots(figsize=(7, 2.2))
    keys = [("certainly_inside", "#0aac23", "certainly inside"), ("ambiguous", "#b3b3b3", "ambiguous"),
            ("certainly_outside", "#dc3c3d", "certainly outside (confident error)")]
    for i, R in enumerate(["2000", "5000", "10000"]):
        left = 0
        for k, col, lab in keys:
            w = v[R][k]
            ax.barh(i, w, left=left, color=col, height=0.6, edgecolor="white", linewidth=2, label=lab if i == 0 else None)
            if w >= 0.08:
                ax.text(left + w / 2, i, f"{w:.0%}", ha="center", va="center", color="white", fontsize=9, fontweight="bold")
            left += w
    ax.set_yticks(range(3), ["2 km", "5 km", "10 km"])
    ax.set_xlim(0, 1)
    ax.xaxis.set_major_formatter(lambda x, _: f"{x:.0%}")
    ax.grid(axis="y", visible=False)
    ax.set_title(f"{c.SOURCE_LABEL[s0]}: decisions with the claimed uncertainty (truth: inside)")
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.25), ncol=3, fontsize=9)
    c.save(fig, "geofence_uncertainty", ds)
    plt.show()
"""
        ),
        md("## 2. Server design: classification accuracy over 17 geofence centres"),
        code(
            """\
cls = ds.classification
design = cls.get("design", {})
rows = []
for s, by_r in cls.items():
    if s == "design":
        continue
    for R, m in by_r.items():
        rows.append({"source": "All sources" if s == "all_sources" else c.SOURCE_LABEL.get(s, s), "radius_km": int(R) // 1000, **m})
confusion = pd.DataFrame(rows).sort_values(["source", "radius_km"]) if rows else pd.DataFrame()
print("design:", design)
confusion
"""
        ),
        code(
            """\
if not confusion.empty:
    fig, ax = plt.subplots(figsize=(7, 3.2))
    for s, g in confusion[confusion.source != "All sources"].groupby("source"):
        key = next(k for k, v in c.SOURCE_LABEL.items() if v == s)
        ax.plot(g.radius_km, g.accuracy, "-o", color=c.SOURCE_COLOR[key], label=s, ms=7, mec="white", mew=2)
        last = g.iloc[-1]
        ax.annotate(f"{last.accuracy:.0%}", (last.radius_km, last.accuracy), xytext=(8, 0), textcoords="offset points", va="center", fontsize=9)
    ax.set_xticks([2, 5, 10], ["2 km", "5 km", "10 km"])
    ax.set_ylim(min(0.5, confusion.accuracy.min() - 0.05), 1.02)
    ax.yaxis.set_major_formatter(lambda x, _: f"{x:.0%}")
    ax.set_xlabel("geofence radius")
    ax.set_ylabel("classification accuracy")
    ax.set_title("Would the IP estimate give the same inside/outside answer as the true position?")
    ax.legend(loc="lower right")
    c.save(fig, "geofence_accuracy", ds)
    plt.show()
"""
        ),
        code(
            """\
out = c.write_output("geofence_analysis", ds, {
    "centred_recall": curve,
    "three_class": three_class,
    "server_design": design,
    "confusion": confusion.to_dict(orient="records") if not confusion.empty else [],
})
print("wrote", out.relative_to(c.REPO))
"""
        ),
    ]
    return nb


def benchmark() -> nbf.NotebookNode:
    nb = nbf.v4.new_notebook()
    md, code = nbf.v4.new_markdown_cell, nbf.v4.new_code_cell
    nb.cells = [
        md(
            "# Spatial index benchmark (synthetic data)\n\n"
            "**Question.** How much faster is `ST_DWithin` on a GiST-indexed geography column than a "
            "sequential scan, as the table grows?\n\n"
            "**Data.** `experiment_results` rows written by `fn_run_spatial_benchmark`: n random points across "
            "Taiwan, each query timed 15 times with `EXPLAIN (ANALYZE, BUFFERS)`, once planned normally and "
            "once with index and bitmap scans disabled. **The points are synthetic**; the timings are real "
            "measurements on a shared Supabase Free-plan instance."
        ),
        code(SETUP + "bench = ds.benchmarks.copy()\nbench\n"),
        md("## Did each method use the intended plan?"),
        code(
            """\
plans_ok = bool(bench.gist_plan_used_index.all() and bench.seq_plan_used_seq_scan.all())
print("all GiST runs used the index and all baseline runs used a sequential scan:", plans_ok)
assert plans_ok
"""
        ),
        md("## Latency against table size\n\nOne panel per query radius, log–log axes, P50 of the repeated queries; GiST is the highlighted series and the sequential scan the muted baseline."),
        code(
            """\
radii = sorted(bench.radius_m.unique())
fig, axes = plt.subplots(1, len(radii), figsize=(3.2 * len(radii), 3.2), sharey=True, squeeze=False)
for ax, r in zip(axes[0], radii):
    g = bench[bench.radius_m == r].sort_values("n_points")
    ax.plot(g.n_points, g.seq_p50_ms, "-o", color=c.BASELINE_COLOR, label="sequential scan", ms=6, mec="white", mew=1.5)
    ax.plot(g.n_points, g.gist_p50_ms, "-o", color=c.GIST_COLOR, label="GiST index", ms=6, mec="white", mew=1.5)
    for _, row in g.iterrows():
        ax.annotate(f"{row.speedup_p50:,.0f}x", (row.n_points, row.gist_p50_ms), xytext=(0, 8),
                    textcoords="offset points", ha="center", fontsize=8, color=c.TEXT_2)
    ax.set_xscale("log"); ax.set_yscale("log")
    ax.margins(x=0.12)
    ax.set_title(f"radius {r / 1000:g} km")
    ax.set_xlabel("points in table")
axes[0][0].set_ylabel("P50 latency (ms)")
axes[0][0].legend(loc="upper left", fontsize=9)
fig.suptitle("ST_DWithin: GiST index vs sequential scan (synthetic points)", y=1.03, fontweight="semibold")
c.save(fig, "benchmark_latency", ds)
plt.show()
"""
        ),
        md("## Scaling\n\nSlope of log(latency) on log(n) per method and radius: a sequential scan should scale close to linearly (slope ≈ 1); the index should grow much more slowly when few rows match."),
        code(
            """\
slopes = []
for r in radii:
    g = bench[bench.radius_m == r]
    if g.n_points.nunique() < 2:
        continue
    for col, name in (("seq_p50_ms", "sequential scan"), ("gist_p50_ms", "GiST")):
        fit = stats.linregress(np.log10(g.n_points), np.log10(g[col]))
        slopes.append({"radius_km": r / 1000, "method": name, "slope": fit.slope, "r2": fit.rvalue**2})
slopes = pd.DataFrame(slopes)
best = bench.loc[bench.speedup_p50.idxmax()]
print(f"largest speed-up: {best.speedup_p50:,.0f}x at {int(best.n_points):,} points, radius {best.radius_m / 1000:g} km")
slopes.round(3)
"""
        ),
        code(
            """\
out = c.write_output("spatial_index_benchmark", ds, {
    "runs": bench.drop(columns=["run_at"]).to_dict(orient="records"),
    "slopes": slopes.to_dict(orient="records"),
    "largest_speedup": {"speedup_p50": float(best.speedup_p50), "n_points": int(best.n_points), "radius_m": float(best.radius_m)},
    "plans_ok": plans_ok,
})
print("wrote", out.relative_to(c.REPO))
"""
        ),
    ]
    return nb


NOTEBOOKS = {
    "geolocation-error.ipynb": geolocation_error,
    "geofence-analysis.ipynb": geofence_analysis,
    "spatial-index-benchmark.ipynb": benchmark,
}

if __name__ == "__main__":
    for name, build in NOTEBOOKS.items():
        nb = build()
        nb.metadata["kernelspec"] = {"name": "python3", "display_name": "Python 3", "language": "python"}
        nbf.write(nb, HERE / name)
        print("wrote", name)
