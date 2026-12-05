// Captures the 1200x750 dashboard snapshot and stores it via the preview function.
//
//   SITE_URL=https://gis.dennisleehappy.org ADMIN_TOKEN=... node scripts/snapshot-preview.mjs
//   node scripts/snapshot-preview.mjs --out preview.png      # capture only, no upload
//
// The image is compressed with pngquant when it is installed. The admin token
// is read from the environment and never printed.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const out = outIdx >= 0 ? args[outIdx + 1] : null;
const site = (process.env.SITE_URL ?? "https://gis.dennisleehappy.org").replace(/\/$/, "");
const functions = (process.env.FUNCTIONS_URL ?? "https://oprpkvnbumambsjazgwr.supabase.co/functions/v1").replace(/\/$/, "");

const browser = await chromium.launch();
let png;
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 750 }, deviceScaleFactor: 1, colorScheme: "light" });
  await page.goto(`${site}/dashboard/?view=preview&lang=en`, { waitUntil: "networkidle" });
  // data-ready flips once live data is loaded and the map has drawn it.
  await page.locator('.preview-frame[data-ready="true"]').waitFor({ timeout: 60_000 });
  // Never publish the bundled fallback data as if it were current.
  if ((await page.locator(".preview-frame").getAttribute("data-live")) !== "true") {
    throw new Error("the dashboard could not reach the live service; not publishing a stale snapshot");
  }
  png = await page.locator(".preview-frame").screenshot({ type: "png", animations: "disabled" });
} finally {
  await browser.close();
}

const raw = join(tmpdir(), `preview-${process.pid}.png`);
writeFileSync(raw, png);
try {
  execFileSync("pngquant", ["--quality=70-95", "--speed=1", "--force", "--output", raw, raw], { stdio: "ignore" });
  png = readFileSync(raw);
} catch {
  console.warn("pngquant not available or failed: uploading the uncompressed PNG");
}
console.log(`snapshot: ${(png.length / 1024).toFixed(0)} KB`);

if (out) {
  writeFileSync(out, png);
  console.log(`written to ${out}`);
} else {
  const token = process.env.ADMIN_TOKEN;
  if (!token) throw new Error("ADMIN_TOKEN is not set");
  const res = await fetch(`${functions}/preview`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "image/png" },
    body: png,
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`upload failed: HTTP ${res.status} ${body}`);
  console.log(`stored: ${body}`);
}
