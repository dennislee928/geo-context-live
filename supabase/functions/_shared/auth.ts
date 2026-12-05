// Device and admin authentication.
//
// Devices sign every request with their own Ed25519 key (the private key never
// leaves the Pi; the database stores only the 32-byte public key):
//
//   canonical = METHOD \n FUNCTION \n TIMESTAMP \n NONCE \n hex(SHA-256(body))
//
// Headers: X-Device-Key (the device's Ed25519 public key, 64 hex chars),
// X-Timestamp (unix seconds), X-Nonce (32 hex chars), X-Signature (base64
// Ed25519 signature of the canonical string). The public key is the device's
// identity: a request is accepted only if that key is registered to an active
// device, the timestamp is within 5 minutes, the signature verifies and the
// nonce has never been used.
import { HttpError } from "./http.ts";

export const MAX_CLOCK_SKEW_S = 300;

const PUBLIC_KEY = /^[0-9a-f]{64}$/;
const NONCE = /^[0-9a-f]{32}$/;
const TIMESTAMP = /^\d{1,12}$/;

export function hex(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function fromHex(s: string): Uint8Array<ArrayBuffer> {
  const clean = s.startsWith("\\x") ? s.slice(2) : s;
  if (!/^([0-9a-f]{2})*$/i.test(clean)) throw new Error("invalid hex");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export function canonicalString(
  method: string,
  fn: string,
  timestamp: string,
  nonce: string,
  bodySha256Hex: string,
): string {
  return [method.toUpperCase(), fn, timestamp, nonce, bodySha256Hex].join("\n");
}

export async function verifyEd25519(
  publicKey: Uint8Array<ArrayBuffer>,
  message: string,
  signatureBase64: string,
): Promise<boolean> {
  let sig: Uint8Array<ArrayBuffer>;
  try {
    sig = fromBase64(signatureBase64);
  } catch {
    return false;
  }
  if (publicKey.length !== 32 || sig.length !== 64) return false;
  const key = await crypto.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, sig, new TextEncoder().encode(message));
}

export interface SignedHeaders {
  publicKeyHex: string;
  timestamp: string;
  nonce: string;
  signature: string;
}

/** Parses and format-checks the signature headers (no I/O). */
export function parseSignedHeaders(req: Request, nowS = Math.floor(Date.now() / 1000)): SignedHeaders {
  const publicKeyHex = (req.headers.get("x-device-key") ?? "").toLowerCase();
  const timestamp = req.headers.get("x-timestamp") ?? "";
  const nonce = req.headers.get("x-nonce") ?? "";
  const signature = req.headers.get("x-signature") ?? "";
  if (!PUBLIC_KEY.test(publicKeyHex) || !TIMESTAMP.test(timestamp) || !NONCE.test(nonce) || signature === "") {
    throw new HttpError(401, "unauthorized", "missing or malformed signature headers");
  }
  if (Math.abs(nowS - Number(timestamp)) > MAX_CLOCK_SKEW_S) {
    throw new HttpError(401, "unauthorized", "timestamp outside the allowed window");
  }
  return { publicKeyHex, timestamp, nonce, signature };
}

/** Finds the active device registered with a public key; null if none. */
export type DeviceLookup = (publicKeyHex: string) => Promise<string | null>;
/** Records a nonce; returns false if it was already used (replay). */
export type NonceStore = (deviceId: string, nonce: string) => Promise<boolean>;

/** Full device authentication. Returns the device id. */
export async function authenticateDevice(
  req: Request,
  fn: string,
  body: string,
  deps: { lookupDevice: DeviceLookup; storeNonce: NonceStore; nowS?: number },
): Promise<string> {
  const h = parseSignedHeaders(req, deps.nowS);
  const canonical = canonicalString(req.method, fn, h.timestamp, h.nonce, await sha256Hex(body));
  if (!(await verifyEd25519(fromHex(h.publicKeyHex), canonical, h.signature))) {
    throw new HttpError(401, "unauthorized", "invalid signature");
  }
  const deviceId = await deps.lookupDevice(h.publicKeyHex);
  if (!deviceId) throw new HttpError(401, "unauthorized", "unknown or inactive device");
  // Only after the signature is valid, so unauthenticated callers cannot fill the table.
  if (!(await deps.storeNonce(deviceId, h.nonce))) {
    throw new HttpError(409, "replay", "nonce already used");
  }
  return deviceId;
}

/** Constant-time comparison of the admin bearer token. */
export function requireAdmin(req: Request): void {
  const expected = Deno.env.get("ADMIN_TOKEN") ?? "";
  const auth = req.headers.get("authorization") ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (expected.length < 32 || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, "unauthorized", "admin token required");
  }
}

export function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) {
    diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  }
  return diff === 0;
}
