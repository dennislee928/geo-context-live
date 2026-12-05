// Saves the current public API responses to public/results.json, the fallback
// the dashboard shows when the live Edge Functions cannot be reached.
//   node scripts/fetch-snapshot.mjs [device]
import { writeFile } from "node:fs/promises";

const BASE = process.env.NEXT_PUBLIC_FUNCTIONS_URL ?? "https://oprpkvnbumambsjazgwr.supabase.co/functions/v1";
const device = process.argv[2] ?? process.env.NEXT_PUBLIC_DEVICE_ALIAS ?? "pi-01";

async function get(path) {
  const res = await fetch(`${BASE}/${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

const metrics = {};
for (const window of ["24h", "7d", "30d", "all"]) {
  for (const radius of [2000, 5000, 10000]) {
    metrics[`${window}:${radius}`] = await get(`spatial-metrics?device=${device}&window=${window}&radius=${radius}`);
  }
}
const telemetry = await get(`public-telemetry?device=${device}&limit=288`);
const snapshot = { generated_at: new Date().toISOString(), device, telemetry, metrics };
await writeFile(new URL("../public/results.json", import.meta.url), JSON.stringify(snapshot) + "\n");
console.log(`saved snapshot for ${device}: ${telemetry.features.length} features, ${Object.keys(metrics).length} metric documents`);
