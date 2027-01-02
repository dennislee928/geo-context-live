"""Exports the de-identified research dataset from PostgreSQL.

    uv run --project research python scripts/export-research-data.py \
        --device pi-01 --out research/data/live

Reads the connection string from DATABASE_URL (preferably the read-only
research_reader role; see supabase/migrations/*_research_export.sql). The
connection string is never printed. Everything exported is at the public
resolution: 5-minute time bins, errors rounded to 100 m, no coordinates, no
provider metadata, no IP addresses.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import UTC, datetime
from pathlib import Path

import pandas as pd
import psycopg


def query(conn, sql: str, params: tuple = ()) -> pd.DataFrame:
    with conn.cursor() as cur:
        cur.execute(sql, params)
        cols = [d.name for d in cur.description]
        return pd.DataFrame(cur.fetchall(), columns=cols)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--device", default="pi-01")
    ap.add_argument("--out", type=Path, default=Path("research/data/live"))
    ap.add_argument("--name", default="live")
    args = ap.parse_args()

    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2

    args.out.mkdir(parents=True, exist_ok=True)
    with psycopg.connect(url, prepare_threshold=None) as conn:
        obs = query(
            conn,
            "select * from public.fn_research_export(%s, '-infinity', 'infinity')",
            (args.device,),
        )
        daily = query(
            conn,
            """select r.day, r.location_source, r.n, r.expected_n, r.n_with_reference,
                      r.err_mean_m, r.err_median_m, r.err_p95_m, r.err_std_m,
                      r.accuracy_coverage, r.ingest_latency_p50_s, r.ingest_latency_p95_s, r.is_synthetic
               from public.daily_rollups r join public.devices d on d.id = r.device_id
               where d.alias = %s and r.location_source <> 'ip:ipapi'
               order by r.day, r.location_source""",
            (args.device,),
        )
        bench = query(
            conn,
            """select run_at,
                      (params ->> 'n_points')::int                    as n_points,
                      (params ->> 'radius_m')::double precision       as radius_m,
                      (params ->> 'repeats')::int                     as repeats,
                      (metrics -> 'gist' ->> 'p50_ms')::double precision    as gist_p50_ms,
                      (metrics -> 'gist' ->> 'p95_ms')::double precision    as gist_p95_ms,
                      (metrics -> 'seqscan' ->> 'p50_ms')::double precision as seq_p50_ms,
                      (metrics -> 'seqscan' ->> 'p95_ms')::double precision as seq_p95_ms,
                      (metrics ->> 'speedup_p50')::double precision         as speedup_p50,
                      (metrics ->> 'rows_matched_mean')::double precision   as rows_matched_mean,
                      (metrics ->> 'gist_plan_used_index')::boolean         as gist_plan_used_index,
                      (metrics ->> 'seqscan_plan_used_seq_scan')::boolean   as seq_plan_used_seq_scan,
                      (metrics ->> 'index_bytes')::bigint                   as index_bytes,
                      (metrics ->> 'table_bytes')::bigint                   as table_bytes,
                      is_synthetic
               from public.experiment_results
               where experiment = 'spatial_index_benchmark' order by run_at""",
        )
        geodesic = query(conn, "select * from public.fn_research_geodesic_check()")
        with conn.cursor() as cur:
            cur.execute(
                "select public.fn_spatial_metrics(%s, 'all', 5000) -> 'geofence_classification'",
                (args.device,),
            )
            classification = cur.fetchone()[0] or {}

    files = {
        "observations.parquet": obs,
        "daily_rollups.parquet": daily,
        "benchmarks.parquet": bench,
        "geodesic_check.parquet": geodesic,
    }
    for name, df in files.items():
        df.to_parquet(args.out / name, index=False)
    (args.out / "geofence_classification.json").write_text(json.dumps(classification, indent=2, default=str) + "\n")

    names = [*files, "geofence_classification.json"]
    manifest = {
        "name": args.name,
        "device_alias": args.device,
        "synthetic": bool(len(obs)) and bool(obs["is_synthetic"].all()),
        "exported_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "resolution": {"time": "5 min bins", "error": "rounded to 100 m", "coordinates": "not exported"},
        "rows": {n: len(df) for n, df in files.items()},
        "observed_from": obs["observed_bin"].min().isoformat() if len(obs) else None,
        "observed_to": obs["observed_bin"].max().isoformat() if len(obs) else None,
        "sha256": {n: hashlib.sha256((args.out / n).read_bytes()).hexdigest() for n in names},
    }
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"exported {len(obs)} observations, {len(daily)} daily rows, {len(bench)} benchmark runs to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
