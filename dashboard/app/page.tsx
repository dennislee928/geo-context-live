import Link from "next/link";

export default function Home() {
  return (
    <main className="prose">
      <h1>Privacy-preserving geospatial telemetry and spatial analytics</h1>
      <p>
        A Raspberry Pi reports where the internet thinks it is. Every five minutes it looks up its own public IP address
        in two geolocation providers and sends the estimates, signed with its own key, to Supabase Edge Functions.
        PostgreSQL + PostGIS stores them and measures:
      </p>
      <ul>
        <li>
          <strong>Location error:</strong> geodesic distance to a reference location (<code>ST_Distance</code>).
        </li>
        <li>
          <strong>Geofencing:</strong> inside/outside decisions at 2, 5 and 10 km (<code>ST_DWithin</code>), and how
          often they agree with the truth.
        </li>
        <li>
          <strong>Uncertainty:</strong> whether a provider&apos;s accuracy circle crosses the geofence boundary (
          <code>ST_Buffer</code>, <code>ST_Intersects</code>, UTM <code>ST_Transform</code>).
        </li>
        <li>
          <strong>Spatial indexing:</strong> GiST vs sequential scan with <code>EXPLAIN ANALYZE</code>.
        </li>
      </ul>
      <p>
        The project demonstrates geographic information science and location uncertainty, not tracking: only generalised
        data is published, the device&apos;s IP address is never stored, and this site never asks for yours.
      </p>
      <p>
        <Link href="/dashboard/">Open the live dashboard →</Link>
        <br />
        <Link href="/methodology/">Read the methodology →</Link>
      </p>
    </main>
  );
}
