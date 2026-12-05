"""Executes the notebooks against a dataset.

    uv run python run_notebooks.py                       # live export, outputs saved in place
    uv run python run_notebooks.py --data data/synthetic --out /tmp/nb   # elsewhere, notebooks untouched
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

import nbformat as nbf
from nbconvert.preprocessors import ExecutePreprocessor

from build_notebooks import NOTEBOOKS

HERE = Path(__file__).parent


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=HERE / "data" / "live")
    ap.add_argument("--out", type=Path, help="write executed notebooks here instead of in place")
    args = ap.parse_args()

    os.environ["GEOCONTEXT_DATA"] = str(args.data.resolve())
    for name in NOTEBOOKS:
        nb = nbf.read(HERE / name, as_version=4)
        ExecutePreprocessor(timeout=600, kernel_name="python3").preprocess(nb, {"metadata": {"path": str(HERE)}})
        target = (args.out or HERE) / name
        target.parent.mkdir(parents=True, exist_ok=True)
        nbf.write(nb, target)
        print("executed", name, "->", target)


if __name__ == "__main__":
    main()
