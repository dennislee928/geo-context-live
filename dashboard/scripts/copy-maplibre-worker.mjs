// MapLibre GL v6 loads its Web Worker from a separate module file, which the
// bundler does not emit. Copy it into public/ so it is served next to the app
// and stays in step with the installed maplibre-gl version.
import { copyFile } from "node:fs/promises";

await copyFile(
  new URL("../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url),
  new URL("../public/maplibre-gl-worker.mjs", import.meta.url),
);
