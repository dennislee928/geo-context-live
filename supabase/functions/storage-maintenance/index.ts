// POST /storage-maintenance  (admin)
// Body: { action: "status" | "enforce" | "log" }. The hourly run itself is a
// pg_cron job inside the database; this endpoint is for inspection and
// manual runs.
import "@supabase/functions-js/edge-runtime.d.ts";
import { requireAdmin } from "../_shared/auth.ts";
import { admin, rpc } from "../_shared/db.ts";
import { fromPostgres, handler, HttpError, json, parseJson, readBody } from "../_shared/http.ts";
import { describe, MaintenanceRequest } from "../_shared/schemas.ts";

export default {
  fetch: handler(["POST"], async (req) => {
    requireAdmin(req);
    const parsed = MaintenanceRequest.safeParse(parseJson(await readBody(req, 1024)));
    if (!parsed.success) throw new HttpError(400, "invalid", describe(parsed.error));

    switch (parsed.data.action) {
      case "status":
        return json(await rpc("fn_storage_status", {}));
      case "enforce":
        return json(await rpc("fn_enforce_storage_budget", { p_trigger: "manual" }));
      case "log": {
        const { data, error } = await admin()
          .from("storage_maintenance_log")
          .select("*")
          .order("run_at", { ascending: false })
          .limit(50);
        if (error) throw fromPostgres(error);
        return json(data);
      }
    }
  }, "none"),
};
