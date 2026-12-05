import { assertEquals } from "@std/assert";
import { fromPostgres, handler, HttpError, intParam, json, parseJson, publicDevice } from "./http.ts";

const ok = handler(["GET"], () => Promise.resolve(json({ ok: true })));

Deno.test("CORS: an allowed origin is echoed back", async () => {
  Deno.env.set("ALLOWED_ORIGINS", "https://geocontext.example,http://localhost:3000");
  const res = await ok(new Request("http://x/f", { headers: { origin: "https://geocontext.example" } }));
  assertEquals(res.headers.get("access-control-allow-origin"), "https://geocontext.example");
  await res.body?.cancel();
});

Deno.test("CORS: other origins get no allow-origin header", async () => {
  Deno.env.set("ALLOWED_ORIGINS", "https://geocontext.example");
  const res = await ok(new Request("http://x/f", { headers: { origin: "https://evil.example" } }));
  assertEquals(res.headers.get("access-control-allow-origin"), null);
  await res.body?.cancel();
});

Deno.test("CORS: preflight returns 204 with headers", async () => {
  Deno.env.set("ALLOWED_ORIGINS", "https://geocontext.example");
  const res = await ok(new Request("http://x/f", { method: "OPTIONS", headers: { origin: "https://geocontext.example" } }));
  assertEquals(res.status, 204);
  assertEquals(res.headers.get("access-control-allow-origin"), "https://geocontext.example");
});

Deno.test("CORS: 'any' mode allows every origin (public images)", async () => {
  const any = handler(["GET"], () => Promise.resolve(json({})), "any");
  const res = await any(new Request("http://x/f", { headers: { origin: "https://mail.example" } }));
  assertEquals(res.headers.get("access-control-allow-origin"), "*");
  await res.body?.cancel();
});

Deno.test("wrong methods get 405 with Allow", async () => {
  const res = await ok(new Request("http://x/f", { method: "POST" }));
  assertEquals(res.status, 405);
  assertEquals(res.headers.get("allow"), "GET");
  await res.body?.cancel();
});

Deno.test("HttpErrors become JSON error responses", async () => {
  const h = handler(["GET"], () => Promise.reject(new HttpError(400, "invalid", "nope")));
  const res = await h(new Request("http://x/f"));
  assertEquals(res.status, 400);
  assertEquals(await res.json(), { error: "invalid", message: "nope" });
});

Deno.test("unexpected errors are 500 without details", async () => {
  const h = handler(["GET"], () => Promise.reject(new Error("secret internal detail")));
  const res = await h(new Request("http://x/f"));
  assertEquals(res.status, 500);
  assertEquals((await res.json()).message, "internal error");
});

Deno.test("Postgres SQLSTATEs map to HTTP statuses", () => {
  assertEquals(fromPostgres({ code: "22023" }).status, 400);
  assertEquals(fromPostgres({ code: "23514" }).status, 400);
  assertEquals(fromPostgres({ code: "28000" }).status, 401);
  assertEquals(fromPostgres({ code: "P0002" }).status, 404);
  assertEquals(fromPostgres({ code: "57014" }).status, 504);
  assertEquals(fromPostgres({ code: "XX000" }).status, 500);
});

Deno.test("intParam enforces allow-lists and ranges", () => {
  const url = new URL("http://x/f?radius=5000&limit=9999&bad=1e3");
  assertEquals(intParam(url, "radius", { default: 1, allowed: [2000, 5000] }), 5000);
  assertEquals(intParam(url, "missing", { default: 7 }), 7);
  for (const call of [
    () => intParam(url, "limit", { default: 1, min: 1, max: 2016 }),
    () => intParam(url, "bad", { default: 1 }),
    () => intParam(new URL("http://x/f?radius=3000"), "radius", { default: 1, allowed: [2000, 5000] }),
  ]) {
    let status = 0;
    try {
      call();
    } catch (e) {
      status = (e as HttpError).status;
    }
    assertEquals(status, 400);
  }
});

Deno.test("publicDevice serves only configured aliases", () => {
  Deno.env.set("PUBLIC_DEVICE_ALIASES", "pi-01,demo-synthetic");
  assertEquals(publicDevice(new URL("http://x/f")), "pi-01");
  assertEquals(publicDevice(new URL("http://x/f?device=demo-synthetic")), "demo-synthetic");
  let status = 0;
  try {
    publicDevice(new URL("http://x/f?device=someone-else"));
  } catch (e) {
    status = (e as HttpError).status;
  }
  assertEquals(status, 404);
});

Deno.test("parseJson treats empty as {} and rejects invalid JSON with 400", () => {
  assertEquals(parseJson(""), {});
  assertEquals(parseJson('{"a":1}'), { a: 1 });
  let status = 0;
  try {
    parseJson("{nope");
  } catch (e) {
    status = (e as HttpError).status;
  }
  assertEquals(status, 400);
});
