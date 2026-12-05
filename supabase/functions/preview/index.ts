// GET  /preview  (reference: /api/public/preview.png)
//      Redirects to the latest dashboard snapshot in public Storage.
// POST /preview  (admin) stores a new snapshot; see snapshot.ts.
import "@supabase/functions-js/edge-runtime.d.ts";
import { admin } from "../_shared/db.ts";
import { handler, HttpError } from "../_shared/http.ts";
import { createSnapshotHandler, type PreviewStore } from "./snapshot.ts";

const BUCKET = "previews";

const store: PreviewStore = {
  async put(name, bytes) {
    const { error } = await admin().storage.from(BUCKET).upload(name, bytes, {
      contentType: "image/png",
      upsert: true,
      cacheControl: name === "latest.png" ? "300" : "86400",
    });
    if (error) throw error;
  },
  async list() {
    const { data, error } = await admin().storage.from(BUCKET).list("", { limit: 1000 });
    if (error) throw error;
    return (data ?? []).map((f) => f.name);
  },
  async remove(names) {
    const { error } = await admin().storage.from(BUCKET).remove(names);
    if (error) throw error;
  },
};

const snapshot = createSnapshotHandler(store);

function redirect(): Promise<Response> {
  // SUPABASE_URL is an internal address in local development, so allow an override.
  const base = Deno.env.get("PUBLIC_SUPABASE_URL") ?? Deno.env.get("SUPABASE_URL");
  if (!base) throw new HttpError(500, "config", "SUPABASE_URL is not set");
  return Promise.resolve(
    new Response(null, {
      status: 302,
      headers: {
        Location: `${base.replace(/\/$/, "")}/storage/v1/object/public/${BUCKET}/latest.png`,
        "Cache-Control": "public, max-age=300",
      },
    }),
  );
}

export default {
  fetch: handler(["GET", "POST"], (req) => (req.method === "POST" ? snapshot(req) : redirect()), "any"),
};
