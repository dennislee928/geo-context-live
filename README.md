# GeoContext Live

**Privacy-preserving geospatial IoT telemetry and spatial analytics with PostGIS.**

A Raspberry Pi reports where the internet thinks it is. Every five minutes it looks up its own public IP address in
two local databases (MaxMind GeoLite2 and IP2Location LITE) and sends the estimates, signed with its own key, to Supabase Edge Functions. PostgreSQL +
PostGIS measures the location error, geofence decisions, the effect of location uncertainty and the speed-up from a
spatial index. A static dashboard shows only generalised data.

> The project demonstrates geographic information science and location uncertainty. It does not track people:
> the device's IP address is never stored, the public data is generalised to ≈ 1 km, and neither the website nor
> its email images collect anything about visitors.

**[Live dashboard](https://gis.dennisleehappy.org/dashboard/)** ·
**[Methodology](https://gis.dennisleehappy.org/methodology/)** ·
**[Results](docs/RESULTS.md)** ·
**[Email embed](https://gis.dennisleehappy.org/email/)** · English / 繁體中文

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25515685.svg)](https://doi.org/10.5281/zenodo.25515685)

[![Dashboard snapshot](docs/email/preview.png)](https://gis.dennisleehappy.org/dashboard/)

## Research questions

1. How large is the error of IP geolocation for a fixed device, per provider, and how stable is it over time?
2. Can a provider's claimed accuracy radius be trusted?
3. How does location uncertainty affect geofence decisions at 2, 5 and 10 km?
4. How much faster is a GiST-indexed `ST_DWithin` than a sequential scan as the table grows?

Methods in [METHODOLOGY.md](docs/METHODOLOGY.md) ([繁體中文](docs/METHODOLOGY.zh-Hant.md)); measured results in
[RESULTS.md](docs/RESULTS.md), generated from the [notebooks](research). Results are marked **preliminary** until at
least 14 days and several IP-address changes have been recorded.

## Architecture

```mermaid
flowchart LR
  Pi["Raspberry Pi agent (Rust)"] -- "Ed25519-signed batches, no IP" --> EF["Supabase Edge Functions"]
  EF <--> DB[("PostgreSQL + PostGIS")]
  Web["Static dashboard (Next.js, Vercel)"] -- "generalised data only" --> EF
  Mail["Email &lt;img&gt;"] -- "same URL for everyone" --> EF
  NB["Notebooks"] -. "de-identified export" .-> DB
```

Details, trust boundaries and the test matrix: [ARCHITECTURE.md](docs/ARCHITECTURE.md). Data handling:
[PRIVACY.md](docs/PRIVACY.md).

## PostGIS in use

| Capability | Used for |
|---|---|
| `ST_MakePoint`, `ST_SetSRID`, `geography(Point, 4326)` | storing estimates in WGS 84 |
| `ST_Distance` (geography) | geodesic error to the reference; implied speed; distance between providers |
| `ST_DWithin` | geofence membership; 17-centre classification design; benchmark query |
| `ST_Buffer`, `ST_Intersects`, `ST_Area`, `ST_Transform` (local UTM zone) | overlap of the uncertainty disc with a geofence |
| `ST_SnapToGrid` | 0.01° public generalisation |
| `ST_AsGeoJSON` | public telemetry for the map |
| GiST index, `EXPLAIN (ANALYZE, BUFFERS)` | index vs sequential-scan benchmark |

## Repository

| Part | Path |
|---|---|
| Raspberry Pi agent (Rust) | [`agent/raspberry-pi`](agent/raspberry-pi) |
| Database schema, SQL functions, pgTAP tests | [`supabase/migrations`](supabase/migrations), [`supabase/tests`](supabase/tests) |
| Backend (Edge Functions, incl. the PNG/GIF renderer) | [`supabase/functions`](supabase/functions) |
| Dashboard (Next.js + MapLibre, en / zh-Hant) | [`dashboard`](dashboard) |
| Research notebooks and datasets | [`research`](research) |
| Reproducibility check | [`tests/reproducibility`](tests/reproducibility) |
| Documentation and email assets | [`docs`](docs) |

## Reproduce

```sh
# Database, functions and tests (Docker + Supabase CLI 3.5)
supabase start && supabase db reset && supabase test db
cd supabase/functions && deno test --allow-env --allow-read

# Dashboard
cd dashboard && npm ci && npm run build && npx playwright test

# Notebooks on a synthetic dataset with known answers
cd research && uv sync && uv run python synthetic.py --out data/synthetic
uv run python run_notebooks.py --data data/synthetic --out /tmp/nb
uv run python ../tests/reproducibility/check_synthetic.py
```

The Pi agent is cross-compiled with `cargo zigbuild` and installed with
[`deploy/install.sh`](agent/raspberry-pi/deploy/install.sh); see the [agent README](agent/raspberry-pi/README.md).

## Limitations

One device, one ISP and one city; the reference is a landmark proxy rather than GNSS ground truth; provider databases
change over time; IP2Location LITE reports no uncertainty; benchmark timings are from a shared Free-plan instance. GNSS
ground truth and Wi-Fi geolocation are possible extensions.

## License

Code: [MIT](LICENSE).

GeoContext Live uses the IP2Location LITE database for <a href="https://www.ip2location.com">IP geolocation</a> ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)). What that means for published values: [Data licences](docs/METHODOLOGY.md#data-licences).
