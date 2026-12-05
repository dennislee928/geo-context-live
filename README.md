# GeoContext Live

**Privacy-preserving Geospatial IoT Telemetry & Spatial Analytics.**

A Raspberry Pi periodically reports its IP-derived location. Supabase Edge Functions authenticate and validate each report, and PostgreSQL + PostGIS stores it and runs the spatial analytics: geographic distance, geofencing, location uncertainty and spatial-index benchmarks. A static public dashboard shows only generalised data.

> The project demonstrates geographic information science and location uncertainty. It does not track people.

**Live dashboard:** https://gis.dennisleehappy.org/dashboard/ · **Methodology:** https://gis.dennisleehappy.org/methodology/

## Architecture

```
Raspberry Pi (Rust agent)
  └─ signed HTTPS ─▶ Supabase Edge Functions ─▶ PostgreSQL + PostGIS
                                                   │
Public dashboard (static, Vercel) ◀── read-only Edge Functions (generalised data)
```

| Part | Path |
|---|---|
| Raspberry Pi agent (Rust) | [`agent/raspberry-pi`](agent/raspberry-pi) |
| Database schema, SQL, tests | [`supabase/migrations`](supabase/migrations), [`supabase/tests`](supabase/tests) |
| Backend (Edge Functions) | [`supabase/functions`](supabase/functions) |
| Dashboard (Next.js + MapLibre) | [`dashboard`](dashboard) |
| Research notebooks | [`research`](research) |
| Documentation | [`docs`](docs) |

## Status

Work in progress.

## License

[MIT](LICENSE)
