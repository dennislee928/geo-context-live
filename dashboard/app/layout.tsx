import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "GeoContext Live — privacy-preserving geospatial telemetry",
    template: "%s · GeoContext Live",
  },
  description:
    "A Raspberry Pi reports IP-derived location; PostGIS measures distance, geofencing, location uncertainty and spatial-index performance. Only generalised data is public.",
  // No analytics, no cookies, no third-party trackers.
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="brand">
            GeoContext Live
          </Link>
          <nav aria-label="Main">
            <Link href="/dashboard/">Dashboard</Link>
            <Link href="/methodology/">Methodology</Link>
            <Link href="/email/">Email embed</Link>
            <a href="https://github.com/dennislee928/geo-context-live">GitHub</a>
          </nav>
        </header>
        {children}
        <footer className="site-footer">
          Location estimates are generalised to a 0.01° grid and 5-minute bins before they leave the database. This site
          sets no cookies, runs no analytics and never asks for your location.
        </footer>
      </body>
    </html>
  );
}
