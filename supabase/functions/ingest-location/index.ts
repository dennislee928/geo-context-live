// POST /ingest-location: signed location reports from a registered device.
// Body: { observations: [...1..50], status?: {...} }  (see _shared/schemas.ts)
import "@supabase/functions-js/edge-runtime.d.ts";
import { authenticateDevice, fromHex } from "../_shared/auth.ts";
import { admin, rpc } from "../_shared/db.ts";
import { fromPostgres, handler, HttpError, json, parseJson, readBody } from "../_shared/http.ts";
import { describe, IngestRequest } from "../_shared/schemas.ts";

const FUNCTION_NAME = "ingest-location";
const MAX_BODY_BYTES = 64 * 1024;

async function lookupKey(deviceId: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const { data, error } = await admin()
    .from("devices")
    .select("public_key")
    .eq("id", deviceId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw fromPostgres(error);
  return data ? fromHex(data.public_key as string) : null;
}

async function storeNonce(deviceId: string, nonce: string): Promise<boolean> {
  const { error } = await admin().from("device_nonces").insert({ device_id: deviceId, nonce });
  if (!error) return true;
  if (error.code === "23505") return false; // unique violation: replay
  throw fromPostgres(error);
}

export default {
  fetch: handler(["POST"], async (req) => {
    const body = await readBody(req, MAX_BODY_BYTES);
    const deviceId = await authenticateDevice(req, FUNCTION_NAME, body, { lookupKey, storeNonce });

    const parsed = IngestRequest.safeParse(parseJson(body));
    if (!parsed.success) throw new HttpError(400, "invalid", describe(parsed.error));

    const result = await rpc("fn_ingest_batch", {
      p_device_id: deviceId,
      p_items: parsed.data.observations,
      p_status: parsed.data.status ?? null,
    });
    return json(result);
  }, "none"),
};
