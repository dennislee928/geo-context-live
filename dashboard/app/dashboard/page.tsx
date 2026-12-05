import type { Metadata } from "next";
import { Suspense } from "react";
import { Dashboard } from "@/components/Dashboard";

export const metadata: Metadata = {
  title: "Dashboard",
  description: "Live PostGIS analytics of a Raspberry Pi's IP-derived location: error, geofencing, uncertainty and index performance.",
};

export default function DashboardPage() {
  return (
    <main>
      {/* The dashboard reads ?device= from the URL, so it renders in the browser. */}
      <Suspense fallback={<p className="muted">Loading live data…</p>}>
        <Dashboard />
      </Suspense>
    </main>
  );
}
