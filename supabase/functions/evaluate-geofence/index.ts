// POST /evaluate-geofence  (admin)
// Body: { device_alias, from, to }: recompute geofence and anomaly events for a
// range of up to 31 days, e.g. after changing a geofence.
import "@supabase/functions-js/edge-runtime.d.ts";
import { requireAdmin } from "../_shared/auth.ts";
import { rpc } from "../_shared/db.ts";
import { handler, HttpError, json, parseJson, readBody } from "../_shared/http.ts";
import { describe, ReevaluateRequest } from "../_shared/schemas.ts";

export default {
  fetch: handler(["POST"], async (req) => {
    requireAdmin(req);
    const parsed = ReevaluateRequest.safeParse(parseJson(await readBody(req, 4096)));
    if (!parsed.success) throw new HttpError(400, "invalid", describe(parsed.error));
    const { device_alias, from, to } = parsed.data;
    return json(await rpc("fn_reevaluate_events", { p_device_alias: device_alias, p_from: from, p_to: to }));
  }, "none"),
};
