/**
 * Proves the site survives an anti-detect browser profile.
 *
 * Dolphin Anty and similar tools deny Web Storage per-profile. In that
 * environment `window.localStorage` is an accessor that THROWS on read — it
 * does not return null. The old code read it inside a useState initializer,
 * i.e. during render, so React unmounted the whole tree and the user got a
 * blank page.
 *
 * This test injects that exact fault before any app script runs, then checks
 * the page still renders, the age gate still works, and navigation still
 * works. Run with:  pnpm exec playwright test
 */
import { createServer, type Server } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { test, expect, type Page } from "@playwright/test";

// Resolved from the config's cwd (repo root) rather than import.meta.url:
// the root package.json is not "type": "module", so import.meta is illegal
// in a file Playwright loads through CJS.
const ROOT = join(process.cwd(), "artifacts/greenways/dist/public");
const BASE = "/greenway/";
const PORT = 4173;
const ORIGIN = `http://127.0.0.1:${PORT}`;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".txt": "text/plain; charset=utf-8",
};

let server: Server;

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
      // Project Pages serves under a subpath; mirror that here.
      const raw = url.pathname.startsWith(BASE)
        ? url.pathname.slice(BASE.length)
        : url.pathname;
      // Browsers request the space in "…_n (1)-….mp4" as %20; GitHub Pages
      // decodes it before hitting the filesystem, so we must too or every
      // filename with a space 404s here and only here.
      let decoded = raw;
      try {
        decoded = decodeURIComponent(raw);
      } catch {
        decoded = raw;
      }
      const relClean = normalize(decoded).replace(/^(\.\.[/\\])+/, "");
      // normalize("") yields "." and normalize("/") yields "/"; both mean
      // "serve index.html", and missing this 404s the document while the
      // assets still load — which renders a silently blank page.
      const isRoot = relClean === "/" || relClean === "." || relClean === "";
      const file = isRoot ? join(ROOT, "index.html") : join(ROOT, relClean);

      const info = await stat(file);
      if (info.isDirectory()) throw new Error("directory");

      const body = await readFile(file);
      res.writeHead(200, {
        "content-type": MIME[extname(file)] ?? "application/octet-stream",
      });
      res.end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
    }
  });

  await new Promise<void>((resolve) => server.listen(PORT, resolve));
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/**
 * Replace localStorage with an object whose accessors throw, exactly as a
 * profile with storage denied does. Placed in an init script so it runs
 * before any module code evaluates.
 */
const BLOCK_STORAGE = `
  const deny = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  Object.defineProperty(window, "localStorage", { get: deny, configurable: true });
  Object.defineProperty(window, "sessionStorage", { get: deny, configurable: true });
`;

/**
 * Collects genuine failures.
 *
 * A console "Failed to load resource" message carries no URL, so it cannot
 * be classified from its text. Instead we record which URLs actually came
 * back non-2xx, then drop the `/api/` ones: those 404s are *correct* here,
 * because the static harness has no Express server — precisely the GitHub
 * Pages situation the app must survive. The app catches them and degrades to
 * 0 likes / no comments. What must never fail is an asset or a render.
 */
class FaultLog {
  readonly errors: string[] = [];
  readonly failedUrls: string[] = [];

  attach(page: Page): void {
    page.on("pageerror", (err) => this.errors.push(String(err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") this.errors.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.status() >= 400) {
        this.failedUrls.push(`${res.status()} ${res.url()}`);
      }
    });
    page.on("requestfailed", (req) => {
      // A media element with preload="metadata" opens a range request and
      // cancels it as soon as it has what it needs. Chromium reports that
      // as net::ERR_ABORTED, and it also shows up when the page navigates
      // away mid-load. Neither is a broken asset, so only genuine transport
      // errors are recorded.
      const reason = req.failure()?.errorText ?? "";
      if (reason === "net::ERR_ABORTED") return;
      this.failedUrls.push(`FAILED ${req.url()} (${reason})`);
    });
  }

  /** Asset/render failures only — expected API absences are excluded. */
  get realFailures(): string[] {
    return this.failedUrls.filter((entry) => !entry.includes("/api/"));
  }

  describe(): string {
    return [...this.errors, ...this.failedUrls].join(" | ");
  }
}

async function openWithFault(page: Page): Promise<FaultLog> {
  const log = new FaultLog();
  log.attach(page);

  await page.addInitScript(BLOCK_STORAGE);
  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  return log;
}

/** Accepts the age gate and waits for the main shell. */
async function acceptAgeGate(page: Page): Promise<void> {
  const agree = page.getByRole("button", { name: /agree/i });
  await expect(agree.first()).toBeVisible({ timeout: 15_000 });
  await agree.first().click();
  await expect(page.getByRole("tablist")).toBeVisible({ timeout: 15_000 });
}

test("renders with Web Storage denied (Dolphin Anty profile)", async ({
  page,
}) => {
  const log = await openWithFault(page);

  // The age gate is the first thing the app renders, and it is the component
  // that used to read localStorage during render.
  const gate = page.getByRole("dialog").or(page.getByRole("alert"));
  await expect(gate.first()).toBeVisible({ timeout: 15_000 });

  // The page must be a real render, not a blank document.
  const rootHtml = await page.locator("#root").innerHTML();
  expect(rootHtml.length).toBeGreaterThan(100);

  expect(log.realFailures, log.describe()).toEqual([]);
  expect(log.errors.filter((e) => !e.includes("Failed to load resource")))
    .toEqual([]);
});

test("age gate can be accepted with storage denied", async ({ page }) => {
  const log = await openWithFault(page);

  // Consent must stick for the session even though nothing persisted.
  await acceptAgeGate(page);

  expect(log.realFailures, log.describe()).toEqual([]);
});

test("media view renders and tabs switch with storage denied", async ({
  page,
}) => {
  const log = await openWithFault(page);
  await acceptAgeGate(page);

  const imagesTab = page.getByRole("tab", { name: /images/i });
  await imagesTab.click();
  await expect(imagesTab).toHaveAttribute("aria-selected", "true");

  const videosTab = page.getByRole("tab", { name: /videos/i });
  await videosTab.click();
  await expect(videosTab).toHaveAttribute("aria-selected", "true");

  expect(log.realFailures, log.describe()).toEqual([]);
});

test("control run: site works with storage available", async ({ page }) => {
  const log = new FaultLog();
  log.attach(page);

  await page.goto(`${ORIGIN}${BASE}`, { waitUntil: "networkidle" });
  await acceptAgeGate(page);

  expect(log.realFailures, log.describe()).toEqual([]);
});
