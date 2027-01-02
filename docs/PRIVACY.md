# Privacy

GeoContext Live studies how uncertain IP geolocation is. It is designed so that it cannot be used to track a person,
including its own operator or the people who look at it.

## What is collected

| Data | Collected? | Notes |
|---|---|---|
| Device's public IP address | **No** | Used in memory on the Pi for the lookups in local databases, then discarded. Never logged, stored or sent; the server rejects any payload with an `ip` field and the database has a check constraint against it |
| IP-derived location estimates | Yes | From MaxMind GeoLite2 and IP2Location LITE, both looked up in local files on the device, with the claimed accuracy radius (`NULL` when none is given). Stored estimates from ipapi.co, used before IP2Location, are not published |
| Provider metadata | Yes, private | City, country, ASN and database build; never returned publicly or exported for research |
| Reference location | Yes, private | A **public landmark proxy** (Taipei Main Station), entered by hand with a consent note. Not the device's position, not a residence. Its coordinates are never returned by the API |
| Device status | Yes | Uptime, CPU temperature, load |
| Visitors to the dashboard | **No** | No cookies, no analytics, no fingerprinting, no location permission requests. The language choice is kept in the browser's `localStorage` only |
| People who open an email with the live image | **No** | See [Email images](#email-images) |

## What is public

The public endpoints return only generalised data:

| Dimension | Public resolution |
|---|---|
| Position | snapped to a 0.01° grid (≈ 1.1 km) |
| Time | 5-minute bins |
| Distance to reference | rounded to 100 m |
| Directions in schematic views | illustrative, not real bearings |
| Device identity | an alias (`pi-01`), never the key or internal id |

The research export (`fn_research_export`) uses the same resolution and contains no coordinates at all, only the
error distance, so the committed dataset in `research/data/live` reveals no more than the public API.

## Access control

- Row-level security is enabled on every table, with **no policies** for the `anon` and `authenticated` roles, and
  all privileges are revoked from them. Nothing is reachable through the public Supabase key.
- Every read goes through an Edge Function with an allow-list of parameters and a fixed response shape.
- The Pi holds only its own Ed25519 private key (generated on the Pi, mode 0600, never copied off it). It has no
  Supabase key.
- CI holds only `ADMIN_TOKEN`, used to upload the daily snapshot; never the service-role key.

## Email images

A live image in an email works like a tracking pixel unless it is designed not to. The `embed-image` endpoint:

- uses **the same URL for every recipient**: no per-recipient identifier, and unknown query parameters are rejected
  with `400`, so a unique URL cannot be built;
- **does not log** requests, IP addresses or user agents, and keeps no request counts;
- sets **no cookies**;
- is cached for 60 s, and mail providers (Gmail, Outlook) fetch it through their own proxies anyway.

The image therefore cannot reveal whether, when or by whom an email was opened. The statically attached PNG (form 1
on `/email`) makes no request at all.

## Retention

Data is kept for as long as the 500 MB Free-plan database allows. When usage passes 80 %, the oldest raw
observations are deleted until it is below 70 %; every day is summarised into `daily_rollups` (counts and error
statistics, no positions) before its rows are deleted. Replay-protection nonces are deleted after 10 minutes. Daily
dashboard snapshots are kept for 30 days.

## Threats considered

| Threat | Mitigation |
|---|---|
| Recovering the reference location from public data | No reference coordinates in any response; distances rounded to 100 m; schematic bearings illustrative |
| Recovering the device's IP address | Never stored; only city-level estimates (themselves generalised to ≈ 1 km) are public |
| Forged or replayed reports | Ed25519 signatures, ±300 s timestamps, single-use nonces |
| Data exposure through the public Supabase key | RLS with no anon policies, privileges revoked; pgTAP tests assert it |
| Tracking email recipients | One URL for all, no logging, no cookies (above) |
| Clickjacking | Only `/embed` may be framed; all other pages send `frame-ancestors 'none'` and `X-Frame-Options: DENY` |
