// POST /run-spatial-benchmark  (admin)
// Body: { n_points, radius_m, repeats? }: one GiST vs sequential-scan
// benchmark run; scripts/run-benchmarks.sh loops over all combinations.
import "@supabase/functions-js/edge-runtime.d.ts";
import { requireAdmin } from "../_shared/auth.ts";
import { rpc } from "../_shared/db.ts";
import { handler, HttpError, json, parseJson, readBody } from "../_shared/http.ts";
import { BenchmarkRequest, describe } from "../_shared/schemas.ts";

export default {
  fetch: handler(["POST"], async (req) => {
    requireAdmin(req);
    const parsed = BenchmarkRequest.safeParse(parseJson(await readBody(req, 4096)));
    if (!parsed.success) throw new HttpError(400, "invalid", describe(parsed.error));
    const { n_points, radius_m, repeats } = parsed.data;
    return json(
      await rpc("fn_run_spatial_benchmark", { p_n_points: n_points, p_radius_m: radius_m, p_repeats: repeats }),
    );
  }, "none"),
};
