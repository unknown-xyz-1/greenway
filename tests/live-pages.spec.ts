/**
 * Verifies the DEPLOYED GitHub Pages site, not the local build.
 *
 * Two things are checked that a local test cannot catch:
 *   1. Every asset actually resolves under the /greenway/ project subpath
 *      (a wrong BASE_PATH 404s every asset while index.html still loads).
 *   2. The site renders inside an anti-detect profile where Web Storage is
 *      denied — the fault that used to blank the page.
 *
 * Run with:  pnpm exec playwright test tests/live-pages.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";

const SITE = "https://unknown-xyz-1.github.io/greenway/";

/** localStorage whose accessor throws, as a storage-denied profile does. */
const BLOCK_STORAGE = `
  const deny = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  Object.defineProperty(window, "localStorage", { get: deny, configurable: true });
  Object.defineProperty(window, "sessionStorage", { get: deny, configurable: true });
`;

class FaultLog {
  readonly errors: string[] = [];
  readonly failedUrls: string[] = [];

  attach(page: Page): void {
    page.on("pageerror", (err) => this.errors.push(String(err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") this.errors.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.status() >= 400) this.failedUrls.push(`${res.status()} ${res.url()}`);
    });
    page.on("requestfailed", (req) => {
      const reason = req.failure()?.errorText ?? "";
      // preload="metadata" cancels its range request once it has enough.
      if (reason === "net::ERR_ABORTED") return;
      this.failedUrls.push(`FAILED ${req.url()} (${reason})`);
    });
  }

  /** The API is not deployed, so /api/ 404s are expected, not regressions. */
  get realFailures(): string[] {
    return this.failedUrls.filter((entry) => !entry.includes("/api/"));
  }

  describe(): string {
    return [...this.errors, ...this.failedUrls].join(" | ");
  }
}

test("live site loads with every asset resolving under /greenway/", async ({
  page,
}) => {
  const log = new FaultLog();
  log.attach(page);

  await page.goto(SITE, { waitUntil: "networkidle" });

  // No request may have escaped the project subpath.
  expect(log.realFailures, log.describe()).toEqual([]);

  const agree = page.getByRole("button", { name: /agree/i });
  await expect(agree.first()).toBeVisible({ timeout: 20_000 });
  await agree.first().click();

  const tabs = page.getByRole("tablist");
  await expect(tabs).toBeVisible({ timeout: 20_000 });

  // The document must actually be the deployed one.
  await expect(page).toHaveTitle(/Greenway/i);
});

test("live site survives a storage-denied (Dolphin Anty) profile", async ({
  page,
}) => {
  const log = new FaultLog();
  log.attach(page);

  await page.addInitScript(BLOCK_STORAGE);
  await page.goto(SITE, { waitUntil: "networkidle" });

  // The age gate reads storage during render; without the fix this throws
  // SecurityError and React unmounts the whole tree.
  const gate = page.getByRole("dialog");
  await expect(gate.first()).toBeVisible({ timeout: 20_000 });

  const rootHtml = await page.locator("#root").innerHTML();
  expect(rootHtml.length).toBeGreaterThan(100);

  const agree = page.getByRole("button", { name: /agree/i });
  await expect(agree.first()).toBeVisible({ timeout: 20_000 });
  await agree.first().click();
  await expect(page.getByRole("tablist")).toBeVisible({ timeout: 20_000 });

  expect(log.realFailures, log.describe()).toEqual([]);
  expect(
    log.errors.filter((e) => !e.includes("Failed to load resource")),
    log.describe(),
  ).toEqual([]);
});

test("live media view renders video cards", async ({ page }) => {
  const log = new FaultLog();
  log.attach(page);

  await page.goto(SITE, { waitUntil: "networkidle" });

  const agree = page.getByRole("button", { name: /agree/i });
  await expect(agree.first()).toBeVisible({ timeout: 20_000 });
  await agree.first().click();

  // Cards carry a real <video> with a resolvable src under the subpath.
  const videos = page.locator("video");
  await expect(videos.first()).toBeVisible({ timeout: 20_000 });

  const srcs = await videos.evaluateAll((els) =>
    els.map((el) => el.getAttribute("src") ?? ""),
  );
  expect(srcs.length).toBeGreaterThan(0);
  for (const src of srcs) {
    expect(src.startsWith("/greenway/"), `bad src: ${src}`).toBe(true);
  }

  // The image with a space in its filename is the one most likely to 404.
  const images = page.locator("img");
  const count = await images.count();
  for (let i = 0; i < count; i += 1) {
    const src = await images.nth(i).getAttribute("src");
    if (src) expect(src.startsWith("/greenway/"), `bad img: ${src}`).toBe(true);
  }

  expect(log.realFailures, log.describe()).toEqual([]);
});

/** Elements wider than the viewport cause a horizontal scrollbar on mobile. */
async function overflowingElements(page: Page) {
  return page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    return Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left < -1 || rect.right > viewportWidth + 1;
      })
      .map((element) => ({
        tag: element.tagName,
        className: element.className,
        left: Math.round(element.getBoundingClientRect().left),
        right: Math.round(element.getBoundingClientRect().right),
        viewportWidth,
      }))
      .slice(0, 10);
  });
}

for (const viewport of [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`live layout fits the ${viewport.name} viewport with real media`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });

    await page.goto(SITE, { waitUntil: "networkidle" });

    const agree = page.getByRole("button", { name: /agree/i });
    await expect(agree.first()).toBeVisible({ timeout: 20_000 });
    await agree.first().click();

    await expect(page.getByRole("heading", { name: "Leak videos" })).toBeVisible({
      timeout: 20_000,
    });

    // Five cards, each with a video that actually decoded a frame.
    await expect(page.locator(".video-card")).toHaveCount(5);

    // The cards use preload="metadata", so the metadata request is still in
    // flight when the grid appears. Poll rather than assert a snapshot.
    await expect
      .poll(
        async () =>
          page.locator(".video-card video").evaluateAll((els) => {
            const videos = els as HTMLVideoElement[];
            return {
              count: videos.length,
              withSrc: videos.filter((v) => !!v.currentSrc).length,
              decoded: videos.filter(
                (v) => v.readyState >= 1 && v.videoWidth > 0 && v.videoHeight > 0,
              ).length,
            };
          }),
        { timeout: 30_000, message: "all five videos load their metadata" },
      )
      .toEqual({ count: 5, withSrc: 5, decoded: 5 });

    expect(await overflowingElements(page)).toEqual([]);

    // The other tab renders too.
    await page.getByRole("tab", { name: "Images" }).click();
    await expect(page.getByRole("tab", { name: "Images" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await overflowingElements(page)).toEqual([]);
  });
}
