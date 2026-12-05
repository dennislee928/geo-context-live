import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Metadata } from "next";
import { marked } from "marked";
import { Methodology } from "@/components/Methodology";

export const metadata: Metadata = {
  title: "Methodology",
  description: "How GeoContext Live measures IP geolocation error, geofence accuracy, uncertainty and spatial-index performance.",
};

async function render(file: string): Promise<string> {
  const source = await readFile(path.join(process.cwd(), "..", "docs", file), "utf8");
  // Tables can be wider than a phone: let them scroll on their own.
  return (await marked.parse(source, { gfm: true })).replace(/<table>/g, '<div class="table-scroll"><table>').replace(/<\/table>/g, "</table></div>");
}

// docs/METHODOLOGY.md and its Traditional Chinese translation are the single sources.
export default async function MethodologyPage() {
  const [en, zh] = await Promise.all([render("METHODOLOGY.md"), render("METHODOLOGY.zh-Hant.md")]);
  return <Methodology html={{ en, "zh-Hant": zh }} />;
}
