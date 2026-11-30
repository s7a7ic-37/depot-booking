import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, expect, webkit } from "@playwright/test";

const origin = "http://127.0.0.1:4186";
const assets = new URL("../../api/wwwroot/", import.meta.url);
const date = "2026-11-30";
const old = { id: 42, bay: 1, hour: 8, reference: "ORIGINAL-LOAD" };
const competing = { id: 43, bay: 1, hour: 9, reference: "OTHER-LOAD" };
const board = { date, firstDay: date, lastDay: "2026-12-14", bayCount: 3, firstHour: 8, lastHour: 16, availableFrom: 8 };
const cases = [
  {
    name: "reservation 409 followed by a failed refresh", code: 409, bookings: [competing],
    message: "This slot was just booked. Refresh the schedule before choosing another time.",
  },
  {
    name: "move 409 followed by a failed refresh", code: 409, move: true, bookings: [old, competing],
    message: "That slot is taken. Refresh the schedule before choosing another time.",
  },
  {
    name: "move 404 followed by a failed refresh", code: 404, move: true, bookings: [],
    message: "The original booking is no longer available to move. Refresh the schedule.",
  },
  {
    name: "reservation with no response", code: null,
    message: "Could not confirm the booking. Check the schedule before trying again.",
  },
];

function serveAsset(route, path) {
  const file = path === "/" ? "index.html" : path.slice(1);
  return route.fulfill({ path: fileURLToPath(new URL(file, assets)) });
}

async function verifyInitialRetry(page, recovers) {
  let reads = 0;
  await page.clock.install();
  await page.route(origin + "/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path !== "/api/board") return serveAsset(route, path);
    assert.equal(route.request().method(), "GET");
    reads += 1;
    if (reads === 1 || !recovers) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { ...board, bookings: [] } });
  });
  const first = page.waitForResponse(response => response.url() === origin + "/api/board");
  await page.goto(origin);
  assert.equal((await first).status(), 503);
  await expect(page.getByRole("status")).toContainText("Loading schedule");
  await expect(page.getByRole("button", { name: "Retry schedule" })).toHaveCount(0);
  const demo = page.getByRole("link", { name: "Try the browser-only demo" });
  await expect(demo).toHaveCount(0);
  await page.clock.fastForward(50_000);
  if (recovers) {
    await expect(page.getByLabel("Booking date")).toBeVisible();
    await expect(demo).toHaveCount(0);
  } else {
    await expect(page.getByRole("button", { name: "Retry schedule" })).toBeVisible();
    await expect(demo).toBeVisible();
    await expect(demo).toHaveAttribute("href", "https://depot.artemislab.co.uk/");
    assert.ok((await demo.boundingBox()).height >= 44);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.equal(reads, 2);
}

async function verify(page, scenario) {
  const writes = [];
  let reads = 0;
  await page.route(origin + "/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/board") {
      reads++;
      if (reads === 2) return route.fulfill({ status: 503 });
      const bookings = reads === 1 ? (scenario.move ? [old] : []) : scenario.bookings;
      return route.fulfill({ json: { ...board, bookings } });
    }
    if (path.startsWith("/api/bookings")) {
      writes.push([request.method(), path, request.postDataJSON()]);
      return scenario.code ? route.fulfill({ status: scenario.code }) : route.abort();
    }
    return serveAsset(route, path);
  });

  await page.goto(origin);
  await expect(page.getByText("Reserve an hour for a delivery or collection.")).toBeVisible();
  const reference = page.getByLabel("Load reference");
  await reference.fill("KEEP-REFERENCE");
  if (scenario.move) await page.getByRole("button", { name: "Move bay 1 at 08:00" }).click();
  const candidate = page.getByRole("button", { name: "09:00 Available, Bay 1", exact: true });
  await candidate.click();
  await page.getByRole("button", { name: scenario.move ? "Confirm move" : "Reserve slot" }).press("Enter");
  const status = page.getByRole("status");
  await expect(status).toHaveText(scenario.message);
  await expect(status).toHaveAttribute("data-failed", "true");

  const input = { date, bay: 1, hour: 9 };
  const expected = scenario.move
    ? ["POST", "/api/bookings/42/move", input]
    : ["POST", "/api/bookings", { ...input, reference: "KEEP-REFERENCE" }];
  assert.deepEqual(writes, [expected]);
  if (!scenario.code) {
    assert.equal(reads, 1);
    await expect(reference).toHaveValue("KEEP-REFERENCE");
    await expect(candidate).toHaveAttribute("aria-pressed", "true");
    return;
  }

  assert.equal(reads, 2);
  await expect(candidate).toHaveAttribute("aria-pressed", "false");
  const stillMoving = scenario.move && scenario.code === 409;
  await expect(page.getByRole("button", { name: stillMoving ? "Confirm move" : "Reserve slot" })).toBeDisabled();
  if (stillMoving) await expect(page.getByRole("button", { name: "Keep current booking" })).toBeEnabled();
  else await expect(reference).toHaveValue("KEEP-REFERENCE");
  if (!scenario.move) await expect(page.getByRole("heading", { name: "Time slots" })).toBeFocused();

  await page.getByRole("button", { name: "Refresh schedule" }).click();
  await expect(status).toHaveText("");
  await expect(reference).toHaveValue("KEEP-REFERENCE");
  await expect(page.getByText(old.reference, { exact: true })).toHaveCount(stillMoving ? 1 : 0);
  if (scenario.code === 409) {
    await expect(page.getByRole("button", { name: "09:00 Booked, Bay 1", exact: true })).toBeDisabled();
  }
  assert.equal(reads, 3);
  assert.deepEqual(writes, [expected]);
}

for (const [engine, width] of [[chromium, 1280], [webkit, 320]]) {
  test(`${engine.name()} ${width}px`, async (parent) => {
    const browser = await engine.launch();
    try {
      await parent.test("an initial 503 gets one automatic read retry", async () => {
        const page = await browser.newPage({ viewport: { width, height: 880 }, isMobile: width === 320 });
        try { await verifyInitialRetry(page, true); }
        finally { await page.close(); }
      });
      await parent.test("an unavailable initial schedule links to the browser-only demo", async () => {
        const page = await browser.newPage({ viewport: { width, height: 880 }, isMobile: width === 320 });
        try { await verifyInitialRetry(page, false); }
        finally { await page.close(); }
      });
      for (const scenario of cases) {
        await parent.test(scenario.name, async () => {
          const page = await browser.newPage({ viewport: { width, height: 880 }, isMobile: width === 320 });
          try {
            await verify(page, scenario);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
          } finally {
            await page.close();
          }
        });
      }
    } finally {
      await browser.close();
    }
  });
}
