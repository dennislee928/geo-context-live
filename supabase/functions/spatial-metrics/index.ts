// GET /spatial-metrics?device=&window=24h|7d|30d|all&radius=2000|5000|10000
// (reference: /api/public/spatial-metrics)
import "@supabase/functions-js/edge-runtime.d.ts";
import { rpc } from "../_shared/db.ts";
import { handler, HttpError, intParam, json, publicDevice } from "../_shared/http.ts";

const WINDOWS = ["24h", "7d", "30d", "all"];
const RADII = [2000, 5000, 10000];

export default {
  fetch: handler(["GET"], async (req) => {
    const url = new URL(req.url);
    const device = publicDevice(url);
    const window = url.searchParams.get("window") || "7d";
    if (!WINDOWS.includes(window)) {
      throw new HttpError(400, "invalid", `window must be one of ${WINDOWS.join(", ")}`);
    }
    const radius = intParam(url, "radius", { default: 5000, allowed: RADII });
    const data = await rpc("fn_spatial_metrics", { p_device_alias: device, p_window: window, p_radius_m: radius });
    return json(data, { maxAge: 300 });
  }),
};
