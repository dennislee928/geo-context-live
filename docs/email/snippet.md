# Email snippet

A short paragraph and links for an email that introduces the project. The live, copy-ready embed forms
(static PNG, clickable PNG, GIF, image URL, iframe) are on **https://gis.dennisleehappy.org/email/**.

## Paragraph

> As an initial step towards my geospatial studies, I have developed a small geospatial telemetry prototype using a
> Raspberry Pi, Supabase Edge Functions and PostGIS. The project explores spatial querying, geographic distance
> calculations, geofencing and the uncertainty associated with IP-derived location estimates.
>
> A privacy-preserving demonstration and its documented methodology are available below:
>
> - Live demonstration: https://gis.dennisleehappy.org/dashboard/
> - Source code: https://github.com/dennislee928/geo-context-live
> - Methodology: https://gis.dennisleehappy.org/methodology/

## Image

Recommended: the **clickable PNG**, so the reader sees the dashboard without opening anything and one click opens the
live version. Either

- copy it from `/email` with **Copy for Gmail/Outlook** and paste it into the message (live image, refreshed when the
  email is opened, with the mail provider's caching), or
- attach [`preview.png`](preview.png) (1200 × 750, a snapshot that never changes) via *Insert photo* and link it to the
  dashboard, if the email should not depend on the live service.

HTML for the live, clickable version:

```html
<a href="https://gis.dennisleehappy.org/dashboard/">
  <img src="https://oprpkvnbumambsjazgwr.supabase.co/functions/v1/embed-image/usage.png"
       width="600" height="375" alt="GeoContext Live — PostGIS spatial analytics"
       style="display:block;border:0;max-width:100%;height:auto">
</a>
```

Do not embed iframes or JavaScript (email clients remove them) and never ask the reader for location permission. The
live image uses one URL for every recipient and its requests are not logged, so it is not a tracking pixel
(see [PRIVACY.md](../PRIVACY.md#email-images)).

## Suggested CV wording

> Demonstrated practical experience in spatial databases, geographic distance calculations, geofencing and
> geolocation uncertainty analysis (PostgreSQL/PostGIS; reproducible analysis in Python).
