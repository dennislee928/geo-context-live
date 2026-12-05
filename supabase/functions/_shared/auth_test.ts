import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import {
  authenticateDevice,
  canonicalString,
  fromHex,
  type DeviceLookup,
  type NonceStore,
  sha256Hex,
  timingSafeEqual,
  verifyEd25519,
} from "./auth.ts";
import { HttpError } from "./http.ts";

// Shared with the Rust agent's tests: tests/vectors/ed25519-request.json
const vector = JSON.parse(
  await Deno.readTextFile(new URL("../../../tests/vectors/ed25519-request.json", import.meta.url)),
);
const DEVICE = "11111111-1111-4111-8111-111111111111";
const NOW = Number(vector.timestamp);

function signedRequest(overrides: Record<string, string> = {}): Request {
  return new Request("http://localhost/ingest-location", {
    method: "POST",
    headers: {
      "x-device-key": vector.public_key_hex,
      "x-timestamp": vector.timestamp,
      "x-nonce": vector.nonce,
      "x-signature": vector.signature_base64,
      ...overrides,
    },
    body: vector.body,
  });
}

function deps(
  used = new Set<string>(),
  registered = true,
): { lookupDevice: DeviceLookup; storeNonce: NonceStore; nowS: number } {
  return {
    lookupDevice: (hex) => Promise.resolve(registered && hex === vector.public_key_hex ? DEVICE : null),
    storeNonce: (id, nonce) => {
      const k = `${id}/${nonce}`;
      if (used.has(k)) return Promise.resolve(false);
      used.add(k);
      return Promise.resolve(true);
    },
    nowS: NOW,
  };
}

Deno.test("canonical string and body hash match the shared vector", async () => {
  assertEquals(await sha256Hex(vector.body), vector.body_sha256_hex);
  assertEquals(
    canonicalString(vector.method, vector.function, vector.timestamp, vector.nonce, vector.body_sha256_hex),
    vector.canonical,
  );
});

Deno.test("the shared vector signature verifies with WebCrypto Ed25519", async () => {
  assert(await verifyEd25519(fromHex(vector.public_key_hex), vector.canonical, vector.signature_base64));
});

Deno.test("a tampered message does not verify", async () => {
  assertFalse(await verifyEd25519(fromHex(vector.public_key_hex), vector.canonical + "x", vector.signature_base64));
  assertFalse(await verifyEd25519(fromHex(vector.public_key_hex), vector.canonical, "not base64!"));
});

Deno.test("a correctly signed request authenticates", async () => {
  const req = signedRequest();
  assertEquals(await authenticateDevice(req, "ingest-location", vector.body, deps()), DEVICE);
});

Deno.test("replaying the same nonce is rejected with 409", async () => {
  const used = new Set<string>();
  await authenticateDevice(signedRequest(), "ingest-location", vector.body, deps(used));
  const err = await assertRejects(
    () => authenticateDevice(signedRequest(), "ingest-location", vector.body, deps(used)),
    HttpError,
  );
  assertEquals(err.status, 409);
});

Deno.test("a modified body is rejected", async () => {
  const err = await assertRejects(
    () => authenticateDevice(signedRequest(), "ingest-location", vector.body.replace("25.05", "25.06"), deps()),
    HttpError,
  );
  assertEquals(err.status, 401);
});

Deno.test("signing for another function is rejected", async () => {
  const err = await assertRejects(
    () => authenticateDevice(signedRequest(), "evaluate-geofence", vector.body, deps()),
    HttpError,
  );
  assertEquals(err.status, 401);
});

Deno.test("timestamps outside 5 minutes are rejected", async () => {
  const d = { ...deps(), nowS: NOW + 301 };
  const err = await assertRejects(
    () => authenticateDevice(signedRequest(), "ingest-location", vector.body, d),
    HttpError,
  );
  assertEquals(err.message, "timestamp outside the allowed window");
});

Deno.test("unknown devices and malformed headers are rejected", async () => {
  // A valid signature from a key that is not registered.
  await assertRejects(
    () => authenticateDevice(signedRequest(), "ingest-location", vector.body, deps(new Set(), false)),
    HttpError,
    "unknown or inactive device",
  );
  // Someone else's key in the header: the signature does not verify.
  await assertRejects(
    () =>
      authenticateDevice(
        signedRequest({ "x-device-key": "ab".repeat(32) }),
        "ingest-location",
        vector.body,
        deps(),
      ),
    HttpError,
  );
  await assertRejects(
    () => authenticateDevice(signedRequest({ "x-nonce": "xyz" }), "ingest-location", vector.body, deps()),
    HttpError,
    "missing or malformed signature headers",
  );
});

Deno.test("a nonce is only stored once the signature is valid", async () => {
  const used = new Set<string>();
  await assertRejects(() =>
    authenticateDevice(signedRequest({ "x-signature": vector.signature_base64.replace(/^./, "A") }), "ingest-location", vector.body, deps(used))
  );
  assertEquals(used.size, 0);
});

Deno.test("timingSafeEqual", () => {
  assert(timingSafeEqual("abc", "abc"));
  assertFalse(timingSafeEqual("abc", "abd"));
  assertFalse(timingSafeEqual("abc", "abcd"));
  assertFalse(timingSafeEqual("", "a"));
});
