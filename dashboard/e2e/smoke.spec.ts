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
