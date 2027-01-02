import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

async function noHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, "page must not scroll sideways").toBeLessThanOrEqual(client);
}

test.describe("dashboard", () => {
  test("loads status tiles from live data or the bundled snapshot", async ({ page }) => {
    await page.goto("/dashboard/?lang=en");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Live spatial telemetry");
    await expect(page.locator(".tile")).toHaveCount(5);
    await expect(page.locator(".tile").nth(3).locator(".value")).toHaveText(/INSIDE|OUTSIDE|—/);
  });

  test("the radius control re-queries PostGIS for the selected geofence", async ({ page }) => {
    await page.goto("/dashboard/?lang=en");
    await page.getByRole("group", { name: "Geofence radius" }).getByRole("button", { name: "10 km" }).click();
    await expect(page.locator(".tile").nth(3).locator(".label")).toHaveText("10 km geofence");
    await expect(page.getByRole("group", { name: "Geofence radius" }).getByRole("button", { name: "10 km" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("falls back to the bundled snapshot when the live service is unreachable", async ({ page }) => {
    await page.route("**/functions/v1/**", (route) => route.abort());
    await page.goto("/dashboard/?lang=en");
    await expect(page.getByRole("status").filter({ hasText: "live service is unreachable" })).toBeVisible();
    await expect(page.locator(".tile")).toHaveCount(5);
  });

  test("snapshot view is a fixed 1200x750 frame", async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 750 });
    await page.goto("/dashboard/?view=preview&lang=en");
    const frame = page.locator(".preview-frame");
    await expect(frame).toBeVisible();
    await expect(page.locator(".site-header")).toBeHidden();
    const box = await frame.boundingBox();
    expect(box?.width).toBe(1200);
    expect(box?.height).toBe(750);
  });
});

test.describe("sources", () => {
  test("shows the IP2Location attribution in both languages", async ({ page }) => {
    for (const lang of ["en", "zh-Hant"]) {
      await page.goto(`/dashboard/?lang=${lang}`);
      await expect(page.locator(".site-footer")).toContainText("GeoContext Live uses the IP2Location LITE database for IP geolocation.");
      await expect(page.locator('.site-footer a[href="https://www.ip2location.com"]')).toBeVisible();
    }
  });

  test("leaves out ipapi.co rows that an older backend still returns", async ({ page }) => {
    const snapshot = JSON.parse(readFileSync("public/results.json", "utf8"));
    const withOld = <T extends { source: string }>(rows: T[]) => [...rows, { ...rows[0], source: "ip:ipapi" }];
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // No snapshot to fall back on, so only the mocked answers can satisfy this.
    await page.route("**/results.json", (route) => route.abort());
    await page.route("**/functions/v1/spatial-metrics**", (route) => {
      const m = structuredClone(snapshot.metrics["7d:5000"]);
      m.geofence_status.sources = withOld(m.geofence_status.sources);
      m.error_by_source = withOld(m.error_by_source);
      m.geofence_classification["ip:ipapi"] = m.geofence_classification["ip:maxmind-geolite2"];
      m.device.alias = "mocked-device";
      return route.fulfill({ json: m });
    });
    await page.route("**/functions/v1/public-telemetry**", (route) =>
      route.fulfill({
        json: {
          ...snapshot.telemetry,
          features: [
            ...snapshot.telemetry.features,
            { ...snapshot.telemetry.features[0], properties: { ...snapshot.telemetry.features[0].properties, source: "ip:ipapi" } },
          ],
        },
      }),
    );
    await page.goto("/dashboard/?lang=en");
    await expect(page.locator(".tile")).toHaveCount(5);
    await expect(page.locator("main")).toContainText("mocked-device");
    await expect(page.locator("main")).toContainText("MaxMind GeoLite2");
    // The one mention left is the note that says the data is not shown.
    await expect(page.getByText(/ipapi/)).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});

test.describe("missing-data warning", () => {
  const NOW = Date.parse("2027-01-03T12:00:00Z");
  const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();

  /** The live answer, with the Pi and each source last heard from `minutes` ago. */
  async function open(page: Page, lang: string, pi: number | null, sources: Record<string, number>) {
    const snapshot = JSON.parse(readFileSync("public/results.json", "utf8"));
    const m = structuredClone(snapshot.metrics["7d:5000"]);
    m.device.last_seen_at = pi == null ? null : minutesAgo(pi);
    m.geofence_status.sources = Object.entries(sources).map(([source, n]) => ({
      ...m.geofence_status.sources[0],
      source,
      observed_at: minutesAgo(n),
    }));
    await page.clock.setFixedTime(NOW);
    await page.route("**/functions/v1/spatial-metrics**", (route) => route.fulfill({ json: m }));
    await page.route("**/functions/v1/public-telemetry**", (route) => route.fulfill({ json: snapshot.telemetry }));
    await page.goto(`/dashboard/?lang=${lang}`);
    await expect(page.locator(".tile")).toHaveCount(5);
  }
  const warnings = (page: Page) => page.locator("main .banner");

  test("names a source that stopped while the Pi went on, in both languages", async ({ page }) => {
    const sources = { "ip:maxmind-geolite2": 5, "ip:ip2location-lite": 60 };
    await open(page, "en", 2, sources);
    await expect(warnings(page)).toHaveCount(1);
    await expect(warnings(page)).toContainText("IP2Location LITE has stopped sending: nothing since 2027-01-03 11:00 UTC");
    await expect(warnings(page)).toContainText("10 of 10 expected reports");
    await open(page, "zh-Hant", 2, sources);
    await expect(warnings(page)).toContainText("IP2Location LITE 已停止傳送");
    await expect(warnings(page)).toContainText("預期的 10 筆回報中缺少 10 筆");
  });

  test("says when the Pi itself stopped, without repeating it per source", async ({ page }) => {
    const sources = { "ip:maxmind-geolite2": 60, "ip:ip2location-lite": 60 };
    await open(page, "en", 60, sources);
    await expect(warnings(page)).toHaveCount(1);
    await expect(warnings(page)).toContainText("nothing received since 2027-01-03 11:00 UTC");
    await expect(warnings(page)).toContainText("12 of 12 expected reports from each source");
    await open(page, "zh-Hant", 60, sources);
    await expect(warnings(page)).toContainText("Pi 已停止傳送");
    await expect(warnings(page)).toContainText("12 筆回報中缺少 12 筆");
  });

  test("still names a source that had stopped before the Pi did", async ({ page }) => {
    await open(page, "en", 60, { "ip:maxmind-geolite2": 60, "ip:ip2location-lite": 180 });
    await expect(warnings(page)).toHaveText([/The Pi has stopped sending/, /IP2Location LITE has stopped sending/]);
  });

  test("stays quiet for a short gap, an absent source and a device never heard from", async ({ page }) => {
    // Two missed reports; observed_at is rounded down to 5 minutes.
    await open(page, "en", 14, { "ip:maxmind-geolite2": 15 });
    await expect(warnings(page)).toHaveCount(0);
    await open(page, "en", 0, { "ip:maxmind-geolite2": 19 });
    await expect(warnings(page)).toHaveCount(0);
    // GNSS is not sent on a schedule.
    await open(page, "en", 1, { "ip:maxmind-geolite2": 5, gnss: 600 });
    await expect(warnings(page)).toHaveCount(0);
    await open(page, "en", null, {});
    await expect(warnings(page)).toHaveCount(0);
  });
});

test.describe("languages", () => {
  test("switches to Traditional Chinese and remembers the choice without cookies", async ({ page, context }) => {
    await page.goto("/dashboard/?lang=en");
    await page.getByRole("group", { name: "Language / 語言" }).getByRole("button", { name: "繁中" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("即時空間遙測");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
    await page.goto("/email/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Email 嵌入");
    expect(await context.cookies()).toEqual([]);
  });

  test("methodology is served in both languages", async ({ page }) => {
    await page.goto("/methodology/?lang=zh-Hant");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("研究方法");
    await page.goto("/methodology/?lang=en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Methodology");
  });
});

test.describe("email embed", () => {
  test("lists the five embed forms; Copy code copies the clickable PNG", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/email/?lang=en");
    await expect(page.locator("section.card h2")).toHaveText([
      "1. Static dashboard PNG",
      "2. Clickable dashboard PNG",
      "3. Animated GIF",
      "4. Remote dynamic image API",
      "5. iframe / JavaScript",
    ]);
    const card = page.locator("section.card").nth(1);
    await card.getByRole("button", { name: "Copy code" }).click();
    await expect(card.getByRole("button", { name: "Copied ✓" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/^<a href="https:\/\/gis\.dennisleehappy\.org\/dashboard\/"><img src="https:\/\/[^"]+\/embed-image\/usage\.png"/);
  });
});

test.describe("responsive @mobile", () => {
  for (const path of ["/", "/dashboard/", "/email/", "/methodology/"]) {
    for (const lang of ["en", "zh-Hant"]) {
      test(`${path} (${lang}) has no horizontal overflow @mobile`, async ({ page }) => {
        await page.goto(`${path}?lang=${lang}`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await noHorizontalOverflow(page);
      });
    }
  }
});

test("only /embed may be framed (vercel.json)", () => {
  const cfg = JSON.parse(readFileSync("vercel.json", "utf8")) as {
    headers: { source: string; headers: { key: string; value: string }[] }[];
  };
  const rule = (path: string) => cfg.headers.filter((h) => new RegExp(`^${h.source.replace("/:path*", "(?:/.*)?")}$`).test(path));
  const keys = (path: string) => Object.fromEntries(rule(path).flatMap((r) => r.headers.map((h) => [h.key, h.value])));

  for (const path of ["/", "/dashboard/", "/email/", "/embedded/", "/methodology/"]) {
    expect(keys(path)["X-Frame-Options"], path).toBe("DENY");
    expect(keys(path)["Content-Security-Policy"], path).toContain("frame-ancestors 'none'");
  }
  for (const path of ["/embed", "/embed/"]) {
    expect(keys(path)["X-Frame-Options"], path).toBeUndefined();
    expect(keys(path)["Content-Security-Policy"], path).toContain("frame-ancestors *");
  }
});
