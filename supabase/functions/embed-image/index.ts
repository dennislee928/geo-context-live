// GET /embed-image/usage.png | /embed-image/usage.gif ?theme=light|dark&w=400..900
// A live image of the dashboard for emails and web pages (see render.ts for
// the privacy rules: one URL for everyone, no request logging, no cookies).
import "@supabase/functions-js/edge-runtime.d.ts";
import { admin, rpc } from "../_shared/db.ts";
import { handler } from "../_shared/http.ts";
import { createEmbedHandler, type LastGoodStore } from "./render.ts";

const BUCKET = "embed";

const store: LastGoodStore = {
  async get(name) {
    const { data, error } = await admin().storage.from(BUCKET).download(`last-good/${name}`);
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  },
  async put(name, bytes, contentType) {
    const { error } = await admin().storage.from(BUCKET).upload(`last-good/${name}`, bytes, {
      contentType,
      upsert: true,
    });
    if (error) throw error;
  },
};

const embed = createEmbedHandler({
  loadMetrics: (device) => rpc("fn_spatial_metrics", { p_device_alias: device, p_window: "7d", p_radius_m: 5000 }),
  store,
});

export default { fetch: handler(["GET", "HEAD"], embed, "any") };
