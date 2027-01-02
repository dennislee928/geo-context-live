# Methodology

GeoContext Live studies how far IP-derived location estimates are from where a device actually is. It also asks what that error means for a simple spatial decision, "is the device inside this geofence?", and how much a spatial index speeds up the queries that answer it. All metrics are computed in PostgreSQL + PostGIS, from measurements, never invented.

## Research questions

1. How large is the error of IP geolocation for a fixed device, per provider, and how stable is it over time?
2. Can a provider's claimed accuracy radius be trusted? In other words, how often is the real error within it?
3. How does location uncertainty affect geofence decisions at 2, 5 and 10 km?
4. How much faster is a GiST-indexed `ST_DWithin` query than a sequential scan as the table grows?

## Data collection

A Raspberry Pi 2 runs a small Rust agent. Every 5 minutes (with up to 5% jitter) the agent:

- finds its public IP address from two independent echo services, which must agree;
- looks up the address in two providers:
  - **MaxMind GeoLite2-City**, a local database updated weekly; it reports an accuracy radius in km, which the agent converts to metres;
  - **IP2Location LITE DB11**, a local database updated on the 1st and 15th of each month; the file has no accuracy radius, so `accuracy_radius_m` is stored as `NULL` rather than guessed.

Until the switch to IP2Location LITE the second source was the ipapi.co web API. Its stored measurements are kept in the database but are left out of every public view, metric, rollup, export and result.

Each request is signed with the device's own Ed25519 key, which never leaves the Pi. The server checks the timestamp, rejects reused nonces, and validates every field before storing it. The IP address itself is held in memory only: it is never logged, stored or sent to the server.

Observations that fail to send are kept in an offline queue (up to 1,000) and sent later. The ingestion latency (`received_at − observed_at`) therefore records outages honestly instead of hiding them.

## Reference location

The error needs a ground truth. In v1 that ground truth is a **reference location** entered manually in a private table. For the live device it is a **public landmark proxy, Taipei Main Station** (25.0478° N, 121.5170° E), not the device's exact position or a residence.

The reported errors are therefore errors relative to that landmark. They include the landmark's own offset from the device, which is small compared with city-level IP error but not zero. A GNSS receiver would provide a better ground truth; it is listed as future work.

## Location error

For an estimate p̂ₜ and the reference location p_ref valid at time t:

  eₜ = ST_Distance(p̂ₜ::geography, p_ref::geography)

This is a geodesic distance on the WGS 84 spheroid, in metres. For each source and time window the dashboard reports n, mean, median, P95 and standard deviation.

- **Accuracy-radius coverage:** the share of observations with eₜ ≤ the claimed accuracy radius. It is only computed for providers that report a radius.
- **Completeness:** observations received divided by observations expected. One observation is expected per 5 minutes per source over the half-open window [start, min(to, now)), where start is the beginning of the window, or the source's first report if it had never reported before. A full day therefore expects 288, and a gap at the start of a day counts as missing. ipapi.co is neither counted nor expected.

## Geofencing and uncertainty

A geofence is a circle (centre, radius). Membership is tested with `ST_DWithin(estimate, centre, radius)` on geography.

Each estimate is also classified by its uncertainty disc, a circle of the claimed accuracy radius r around the estimate. With d the distance from the estimate to the geofence centre:

| Class | Rule |
|---|---|
| certainly inside | d + r ≤ radius |
| certainly outside | d − r ≥ radius |
| ambiguous | otherwise; the overlap share is measured with `ST_Buffer` ∩ geofence after `ST_Transform` to the local UTM zone |
| unknown | the provider reported no accuracy radius |

**Classification accuracy.** Every observation is tested against geofences of 2, 5 and 10 km. Their centres are placed 0, 3, 7, 15 and 30 km from the reference location, at four bearings (17 centres in total). The truth is whether the *reference location* is inside each geofence; the prediction is whether the *estimate* is. The dashboard reports the confusion matrix, accuracy, precision and recall per source and radius.

**Spatial events.** Each new estimate is compared with the previous one from the same source, which yields three kinds of event:

- a geofence enter or exit;
- an implausible jump, when the implied speed exceeds 900 km/h;
- a source disagreement, when two sources reported within ±150 s of each other are more than 25 km apart.

## Spatial index benchmark

`fn_run_spatial_benchmark` builds a synthetic table of n random points across Taiwan, with a GiST index on the geography column. It then times this query 15 times with `EXPLAIN (ANALYZE, BUFFERS)`:

```sql
select count(*) from bench_points where ST_DWithin(location, :center, :radius_m)
```

The first set of timings is planned normally. The second set has index and bitmap scans disabled, which forces a sequential scan. Each run records the P50 and P95 latency and the speed-up, and checks from the plan that each method really used the intended scan. Results are stored with `is_synthetic = true`, and the points are deleted afterwards so they do not use the storage budget.

## Privacy and generalisation

The public endpoints return only generalised data:

- **Position:** snapped to a 0.01° grid (about 1.1 km).
- **Time:** binned to 5 minutes.
- **Distance:** rounded to 100 m (0.1 km).
- **Never returned:** reference coordinates.

No table is readable with a public key; every read goes through an Edge Function that controls exactly which fields leave the database. The dashboard sets no cookies, runs no analytics and never requests the visitor's location.

## Retention

The database runs on the Supabase Free plan (500 MB), and data is kept for as long as space allows. Once an hour, `fn_enforce_storage_budget` estimates the space actually in use: the database size minus reusable space, measured with `pgstattuple_approx`. Above 80% it deletes the oldest raw observations, down to 70%. Before any day is deleted it is summarised into `daily_rollups`, so long-term statistics survive the purge.

## Limitations

- One device, one ISP and one city. The results describe this setting, not IP geolocation in general.
- The reference is a landmark proxy, not GNSS ground truth (see above).
- The providers' databases change over time; MaxMind records its build epoch with each estimate.
- IP2Location LITE gives no uncertainty, so it cannot be classified with uncertainty and has no accuracy-radius coverage.
- The benchmark runs on a shared Free-plan instance, so absolute timings vary between runs. The speed-up ratio is the more stable result.

## Data licences

GeoContext Live uses the IP2Location LITE database for <a href="https://www.ip2location.com">IP geolocation</a>. The database is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) ([DB11 LITE page](https://lite.ip2location.com/database/db11-ip-country-region-city-latitude-longitude-zipcode-timezone)). The database file is never committed or redistributed by this project.

**What share-alike means here.** [IP2Location's FAQ](https://lite.ip2location.com/faq) says ShareAlike applies when modified or derived *database* files are distributed, and that applications which only look addresses up are not Adapted Material; the licence text governs. This project's reading, which is not legal advice:

- Aggregate results (error statistics, geofence confusion matrices, figures) are measurements about the database, not a copy or adaptation of it. They carry the attribution above.
- Values taken from the database and republished (the grid-snapped positions of the public telemetry and map, and anything exported from them) are offered under CC BY-SA 4.0 with the same attribution, so that the share-alike condition is met even if they count as adapted database material.
- Anyone redistributing those positions must keep the attribution and the licence. The MIT licence of this repository covers the code, not those values.
