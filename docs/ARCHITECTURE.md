# Architecture

GeoContext Live has four parts: a Raspberry Pi agent, Supabase Edge Functions (the only backend), PostgreSQL + PostGIS
(the only data store) and a static dashboard on Vercel. Everything that leaves the database goes through an Edge
Function that decides exactly which fields are returned.

```mermaid
flowchart LR
  subgraph Pi["Raspberry Pi 2 (armv7)"]
    A["geocontext-agent (Rust)<br/>every 5 min ± 5%"]
    K[("device.key<br/>Ed25519, 0600")]
    Q[("offline queue<br/>JSONL, ≤ 1,000")]
    M[("GeoLite2-City.mmdb<br/>weekly update")]
    L[("IP2Location LITE DB11<br/>update on the 2nd and 16th")]
  end
  IP["2 public-IP echo services<br/>(must agree)"]
  subgraph SB["Supabase (Free plan)"]
    direction TB
    EF["Edge Functions (Deno)"]
    DB[("PostgreSQL + PostGIS<br/>RLS on, anon: no access")]
    ST[("Storage<br/>previews · embed")]
    CR["pg_cron<br/>storage budget · rollups · nonces"]
  end
  V["Dashboard (Next.js static export)<br/>Vercel · gis.dennisleehappy.org"]
  E["Email / web page<br/>&lt;img&gt; or &lt;iframe&gt;"]
  GH["GitHub Actions<br/>CI · daily snapshot"]

  A -- "public IP (memory only)" --> IP
  A --> M
  A --> L
  A -- "signed batch, no IP" --> EF
  K -.signs.-> A
  A <-.retry.-> Q
  EF <--> DB
  CR --> DB
  EF --> ST
  V -- "GET public endpoints" --> EF
  E -- "GET embed-image" --> EF
  GH -- "POST /preview (admin token)" --> EF
```

## Trust boundaries

| Boundary | Who is trusted with what | Enforced by |
|---|---|---|
| Pi → Edge Functions | The device proves possession of its Ed25519 key; it never holds a Supabase key | Signature over `METHOD\nFUNCTION\nTIMESTAMP\nNONCE\nsha256(body)`, ±300 s clock window, nonce table (replay → 409), registered public key |
| Edge Functions → database | Functions use the service role inside the Edge runtime only | Supabase secrets; the key is never shipped to the Pi, the browser or CI |
| Public → Edge Functions | Anyone may read generalised data | Allow-listed parameters, fixed response shapes, `Cache-Control`; CORS allow-list for JSON, `*` for images |
| Public → database | Nobody | RLS on every table with no policies for `anon`/`authenticated`; `REVOKE ALL` on tables, views and functions |
| CI → Edge Functions | The daily snapshot upload only | `ADMIN_TOKEN` (constant-time comparison); CI never holds the service-role key |
| Other websites → dashboard | Only `/embed` may be framed | Per-path `Content-Security-Policy: frame-ancestors` and `X-Frame-Options` in `vercel.json` |

## Components

### Raspberry Pi agent ([`agent/raspberry-pi`](../agent/raspberry-pi))

Rust binary (`armv7-unknown-linux-gnueabihf`, cross-compiled with `cargo zigbuild`, ~5 MB RSS) running as a
dedicated `geocontext` system user under a hardened systemd unit (`ProtectSystem=strict`, `PrivateDevices`,
`MemoryMax=64M`, no capabilities). It is independent of the other services on the Pi. Each cycle:

1. Asks two echo services for the public IP; they must agree and the address must be public.
2. Looks it up in the local MaxMind and IP2Location databases. The IP stays in memory and goes to no lookup service.
3. Sends the estimates and device status (uptime, CPU temperature, load) as one signed batch; failures go to the
   offline queue and are retried. `400`/`413` answers are dropped, everything else retried.

### Edge Functions ([`supabase/functions`](../supabase/functions))

| Function | Access | Purpose |
|---|---|---|
| `ingest-location` | device signature | Validate and store a batch (≤ 50); any `ip` field is rejected |
| `spatial-metrics` | public | `fn_spatial_metrics` for a window (24h/7d/30d/all) and radius (2/5/10 km) |
| `public-telemetry` | public | Generalised observations as GeoJSON (`ST_AsGeoJSON`) |
| `embed-image` | public | Live dashboard PNG/GIF for emails, drawn by a zero-dependency rasterizer |
| `preview` | public GET, admin POST | Redirect to the daily snapshot; store a new snapshot |
| `evaluate-geofence` | admin | Re-evaluate geofence events for a time range |
| `run-spatial-benchmark` | admin | One GiST-vs-sequential-scan benchmark run |
| `storage-maintenance` | admin | Run or inspect the storage budget |

### Database ([`supabase/migrations`](../supabase/migrations))

All spatial work happens in SQL functions so it can be tested with pgTAP:

| PostGIS capability | Where |
|---|---|
| `ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography` | ingestion (`fn_ingest_batch`) |
| `ST_Distance` on geography (WGS 84 spheroid) | location error, implausible-jump speed, source disagreement |
| `ST_DWithin` | geofence membership, classification design, benchmark query |
| `ST_Buffer` + `ST_Intersects` + `ST_Area` after `ST_Transform` to the local UTM zone | uncertainty overlap (`fn_uncertainty_overlap`, `fn_utm_srid`) |
| `ST_SnapToGrid` | 0.01° public generalisation |
| `ST_AsGeoJSON` | public telemetry |
| GiST indexes + `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` | `fn_run_spatial_benchmark` |

`pg_cron` runs the storage budget hourly, removes old nonces every 10 minutes and rolls up each UTC day.

### Dashboard ([`dashboard`](../dashboard))

Next.js static export (no server code) with MapLibre GL and OpenFreeMap tiles, English and Traditional Chinese,
responsive down to 360 px. It calls the public Edge Functions directly and falls back to a bundled snapshot
(`public/results.json`) if they are unreachable. `/email` offers five copy-ready embed forms; `/embed` is the only
frameable page.

### Research ([`research`](../research))

Notebooks read a de-identified export (`fn_research_export`), never the database. CI regenerates a synthetic dataset
with known parameters and fails unless the notebooks recover them. [`RESULTS.md`](RESULTS.md) is generated from the
notebook outputs.

## Capacity (Supabase Free plan)

| Resource | Budget | Use |
|---|---|---|
| Database | 500 MB | ≈ 280 kB/day of observations; capacity-driven retention purges the oldest raw rows above 80 %, down to 70 %, after rolling them up |
| Edge Function invocations | Free-plan quota | ≈ 8.6 k ingest calls/month; public reads cached 60–300 s |
| Storage | 1 GB | `latest.png` + 30 dated snapshots (≈ 130 kB each) + last-good embed images |
| Project pausing | after a week without activity | the agent writes every 5 minutes |

## Testing

| Layer | Tests |
|---|---|
| SQL | pgTAP: geodesic distances, geofence edges, events, uncertainty classes, RLS and grants, storage budget (no runaway deletes), research export columns |
| Edge Functions | Deno unit tests (signatures, replay, validation, rasterizer PNG/GIF decoding, embed caching and fallbacks, snapshot upload); end-to-end against a local Supabase |
| Agent | `cargo fmt`, `clippy -D warnings`, unit tests with the signature test vectors shared with the Deno side |
| Dashboard | type check, lint, build, Playwright on desktop and a phone viewport (data, fallback, languages, embeds, overflow, frame headers) |
| Research | synthetic ground-truth recovery; committed notebooks must match their generator |
