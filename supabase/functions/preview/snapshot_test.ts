import { assertEquals, assertRejects } from "@std/assert";
import { HttpError } from "../_shared/http.ts";
import { Canvas, encodePng } from "../_shared/raster.ts";
import { createSnapshotHandler, KEEP_DATED, type PreviewStore } from "./snapshot.ts";

const TOKEN = "t".repeat(40);
Deno.env.set("ADMIN_TOKEN", TOKEN);

function memoryStore(initial: string[] = []) {
  const files = new Map<string, Uint8Array>(initial.map((n) => [n, new Uint8Array()]));
  const store: PreviewStore = {
    put: (n, b) => Promise.resolve(void files.set(n, b)),
    list: () => Promise.resolve([...files.keys()]),
    remove: (ns) => Promise.resolve(ns.forEach((n) => files.delete(n))),
  };
  return { store, files };
}

const png = async (w: number, h: number) => (await encodePng(new Canvas(w, h, [[255, 255, 255]]))) as Uint8Array<ArrayBuffer>;
const req = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("http://localhost/preview", {
    method: "POST",
    body,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "image/png", ...headers },
  });
const day = () => new Date("2026-12-05T06:00:00Z");

Deno.test("stores latest.png and a dated copy", async () => {
  const { store, files } = memoryStore();
  const res = await createSnapshotHandler(store, day)(req(await png(1200, 750)));
  assertEquals(res.status, 201);
  assertEquals([...files.keys()].sort(), ["2026-12-05.png", "latest.png"]);
});

Deno.test("keeps only the newest 30 dated snapshots", async () => {
  const names = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10) + ".png");
  const { store, files } = memoryStore([...names, "notes.txt"]);
  await createSnapshotHandler(store, day)(req(await png(1200, 750)));
  const dated = [...files.keys()].filter((n) => /^\d{4}-/.test(n)).sort();
  assertEquals(dated.length, KEEP_DATED);
  assertEquals(dated.at(-1), "2026-12-05.png");
  assertEquals(files.has("notes.txt"), true, "files that are not dated snapshots are left alone");
});

Deno.test("rejects a missing token, non-PNG bodies and odd sizes", async () => {
  const h = createSnapshotHandler(memoryStore().store, day);
  await assertRejects(() => h(req(new Uint8Array(10), { authorization: "Bearer wrong" })), HttpError, "admin token");
  await assertRejects(() => h(req("<html>", { "content-type": "text/html" })), HttpError, "image/png");
  await assertRejects(() => h(req(new TextEncoder().encode("not a png at all, just some text bytes!!"))), HttpError, "PNG");
  await assertRejects(async () => h(req(await png(100, 100))), HttpError, "unexpected snapshot size");
  await assertRejects(() => h(req(new Uint8Array(10), { "content-length": String(3 * 1024 * 1024) })), HttpError, "2 MB");
});
