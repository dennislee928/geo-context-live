import type { Metadata, Viewport } from "next";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { LangProvider } from "@/lib/i18n";
import "./globals.css";

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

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
        <LangProvider>
          <SiteHeader />
          {children}
          <SiteFooter />
        </LangProvider>
      </body>
    </html>
  );
}
