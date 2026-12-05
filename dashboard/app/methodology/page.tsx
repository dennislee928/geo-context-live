import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Metadata } from "next";
import { marked } from "marked";

export const metadata: Metadata = {
  title: "Methodology",
  description: "How GeoContext Live measures IP geolocation error, geofence accuracy, uncertainty and spatial-index performance.",
};

// Rendered once at build time from docs/METHODOLOGY.md (the single source).
export default async function MethodologyPage() {
  const source = await readFile(path.join(process.cwd(), "..", "docs", "METHODOLOGY.md"), "utf8");
  const html = await marked.parse(source, { gfm: true });
  return (
    <main>
      {/* Trusted content: a file in this repository, converted at build time. */}
      <article className="prose" dangerouslySetInnerHTML={{ __html: html }} />
    </main>
  );
}
