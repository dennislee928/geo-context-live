"""Shared helpers for the GeoContext Live notebooks.

Notebooks read a dataset directory (live export or synthetic), never the
database, so every result can be reproduced from committed files.
"""

from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
OUTPUT = ROOT / "output"
FIGURES = REPO / "docs" / "figures"

# Fixed colour per entity (same slots as the dashboard; validated palette).
SOURCE_LABEL = {"ip:maxmind-geolite2": "MaxMind GeoLite2", "ip:ip2location-lite": "IP2Location LITE"}
SOURCE_COLOR = {"ip:maxmind-geolite2": "#257de0", "ip:ip2location-lite": "#f47230"}
# No longer a source: stored ipapi.co data is left out of every result.
WITHDRAWN = "ip:ipapi"
GIST_COLOR = "#00b894"
BASELINE_COLOR = "#b3b3b3"
TEXT_2 = "#666666"
GRID = "#e7e7e7"


@dataclass
class Dataset:
    name: str
    path: Path
    manifest: dict
    observations: pd.DataFrame
    daily: pd.DataFrame
    benchmarks: pd.DataFrame
    geodesic: pd.DataFrame
    classification: dict

    @property
    def synthetic(self) -> bool:
        return bool(self.manifest.get("synthetic"))


def dataset_dir() -> Path:
    """GEOCONTEXT_DATA selects the dataset (default: the committed live export)."""
    return Path(os.environ.get("GEOCONTEXT_DATA", ROOT / "data" / "live")).resolve()


def load(path: Path | None = None) -> Dataset:
    path = path or dataset_dir()
    manifest = json.loads((path / "manifest.json").read_text())
    for name, digest in manifest.get("sha256", {}).items():
        actual = hashlib.sha256((path / name).read_bytes()).hexdigest()
        if actual != digest:
            raise ValueError(f"{name}: checksum mismatch, the dataset was modified after export")
    obs = pd.read_parquet(path / "observations.parquet")
    obs["observed_bin"] = pd.to_datetime(obs["observed_bin"], utc=True)
    daily = pd.read_parquet(path / "daily_rollups.parquet")
    classification = json.loads((path / "geofence_classification.json").read_text())
    obs = obs[obs["location_source"] != WITHDRAWN].reset_index(drop=True)
    if len(daily):
        daily = daily[daily["location_source"] != WITHDRAWN].reset_index(drop=True)
    # A total that includes the withdrawn source cannot be corrected: drop it.
    if classification.pop(WITHDRAWN, None) is not None:
        classification.pop("all_sources", None)
    return Dataset(
        name=manifest["name"],
        path=path,
        manifest=manifest,
        observations=obs,
        daily=daily,
        benchmarks=pd.read_parquet(path / "benchmarks.parquet"),
        geodesic=pd.read_parquet(path / "geodesic_check.parquet"),
        classification=classification,
    )


def style() -> None:
    plt.rcParams.update(
        {
            "figure.dpi": 110,
            "savefig.dpi": 160,
            "font.size": 10,
            "axes.edgecolor": "#c2c2c2",
            "axes.labelcolor": TEXT_2,
            "axes.titlesize": 11,
            "axes.titleweight": "semibold",
            "axes.spines.top": False,
            "axes.spines.right": False,
            "axes.grid": True,
            "grid.color": GRID,
            "grid.linewidth": 0.8,
            "xtick.color": TEXT_2,
            "ytick.color": TEXT_2,
            "legend.frameon": False,
            "lines.linewidth": 2,
        }
    )


def save(fig, name: str, ds: Dataset) -> Path:
    """Saves figures for the live dataset into docs/figures; synthetic runs go to output/."""
    target = (FIGURES if not ds.synthetic else OUTPUT / "figures") / f"{name}.png"
    target.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(target, bbox_inches="tight")
    return target


def write_output(name: str, ds: Dataset, payload: dict) -> Path:
    OUTPUT.mkdir(exist_ok=True)
    target = OUTPUT / f"{name}.{ds.name}.json"
    payload = {"dataset": ds.name, "synthetic": ds.synthetic, "exported_at": ds.manifest.get("exported_at"), **payload}
    target.write_text(json.dumps(payload, indent=2, default=_jsonable) + "\n")
    return target


def _jsonable(v):
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.floating,)):
        return None if np.isnan(v) else float(v)
    if isinstance(v, (pd.Timestamp,)):
        return v.isoformat()
    raise TypeError(type(v))


def bootstrap_ci(x: np.ndarray, stat, n: int = 2000, seed: int = 7, alpha: float = 0.05) -> tuple[float, float]:
    """Percentile bootstrap confidence interval for stat(x)."""
    x = np.asarray(x, dtype=float)
    if len(x) < 2:
        return (float("nan"), float("nan"))
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(x), size=(n, len(x)))
    stats = np.apply_along_axis(stat, 1, x[idx])
    lo, hi = np.quantile(stats, [alpha / 2, 1 - alpha / 2])
    return float(lo), float(hi)


def wilson_ci(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """Wilson score interval for a proportion k/n."""
    if n == 0:
        return (float("nan"), float("nan"))
    p = k / n
    d = 1 + z**2 / n
    centre = (p + z**2 / (2 * n)) / d
    half = z * np.sqrt(p * (1 - p) / n + z**2 / (4 * n**2)) / d
    return float(centre - half), float(centre + half)


def p95(x) -> float:
    return float(np.quantile(x, 0.95))


def km(m: float) -> str:
    return "—" if m is None or np.isnan(m) else (f"{m / 1000:.1f} km" if m >= 1000 else f"{m:.0f} m")
