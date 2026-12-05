// GET /public-telemetry?device=&limit=  (reference: /api/public/telemetry)
// Latest generalised observations as a GeoJSON FeatureCollection.
import "@supabase/functions-js/edge-runtime.d.ts";
import { rpc } from "../_shared/db.ts";
import { handler, intParam, json, publicDevice } from "../_shared/http.ts";

export default {
  fetch: handler(["GET"], async (req) => {
    const url = new URL(req.url);
    const device = publicDevice(url);
    const limit = intParam(url, "limit", { default: 288, min: 1, max: 2016 });
    const data = await rpc("fn_public_telemetry", { p_device_alias: device, p_limit: limit });
    return json(data, { maxAge: 60, contentType: "application/geo+json" });
  }),
};
