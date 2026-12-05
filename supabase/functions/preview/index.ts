// GET /preview  (reference: /api/public/preview.png)
// Redirects to the latest dashboard snapshot in public Storage, which the
// daily snapshot workflow uploads.
import "@supabase/functions-js/edge-runtime.d.ts";
import { handler, HttpError } from "../_shared/http.ts";

export default {
  fetch: handler(["GET"], (_req) => {
    // SUPABASE_URL is an internal address in local development, so allow an override.
    const base = Deno.env.get("PUBLIC_SUPABASE_URL") ?? Deno.env.get("SUPABASE_URL");
    if (!base) throw new HttpError(500, "config", "SUPABASE_URL is not set");
    return Promise.resolve(
      new Response(null, {
        status: 302,
        headers: {
          Location: `${base.replace(/\/$/, "")}/storage/v1/object/public/previews/latest.png`,
          "Cache-Control": "public, max-age=300",
        },
      }),
    );
  }, "any"),
};
