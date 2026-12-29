import "server-only";
import dns from "node:dns";
import { existsSync } from "node:fs";
import { log } from "@/lib/log";
import { detectWalls, isBlockingWarning } from "./detect";
import { BROWSER_USER_AGENT } from "./http";
import { assertUrlShape, hostKey, isBlockedAddress, type UrlPolicy } from "./ssrf";

export interface BrowserResult {
  html: string;
  finalUrl: string;
  status: number;
  screenshot: Buffer | null;
}

export class BrowserUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowserUnavailableError";
  }
}

const SHOW_MORE =
  /^(show|read|see|view) (more|all|full)|more details|full description|specifications$/i;

type Chromium = typeof import("playwright").chromium;
type Browser = import("playwright").Browser;

/** Browsers people already have, for machines where Playwright's own Chromium isn't installed. */
const SYSTEM_BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];

/**
 * Where to find a browser, best first: CHROMIUM_PATH, a Chrome, Edge or Brave already on the
 * computer (a full browser passes more sites' automatic checks than the bundled headless
 * build), then Playwright's own Chromium.
 */
export function browserCandidates(
  env: Record<string, string | undefined> = process.env,
  exists: (path: string) => boolean = existsSync,
): { executablePath?: string; system: boolean }[] {
  const out: { executablePath?: string; system: boolean }[] = [];
  const fromEnv = env.CHROMIUM_PATH?.trim();
  if (fromEnv && exists(fromEnv)) out.push({ executablePath: fromEnv, system: false });
  for (const path of SYSTEM_BROWSERS)
    if (exists(path)) out.push({ executablePath: path, system: true });
  out.push({ system: false });
  return out;
}

async function launch(chromium: Chromium): Promise<{ browser: Browser; system: boolean }> {
  let last: unknown;
  for (const c of browserCandidates()) {
    try {
      const browser = await chromium.launch({ headless: true, executablePath: c.executablePath });
      return { browser, system: c.system };
    } catch (err) {
      last = err;
    }
  }
  log.warn("browser.launch_failed", { error: last });
  throw new BrowserUnavailableError(
    "No browser was found to open this page. Install Google Chrome, or run `npx playwright install chromium`.",
  );
}

/** How long to let a site's automatic "checking your browser" page finish by itself. */
const CHALLENGE_WAIT_MS = 12_000;

async function requestAllowed(raw: string, policy: UrlPolicy): Promise<boolean> {
  try {
    const u = assertUrlShape(raw, policy);
    if (policy.allowlist.has(hostKey(u))) return true;
    const addrs = await dns.promises.lookup(u.hostname.replace(/^\[|\]$/g, ""), { all: true });
    return addrs.length > 0 && !addrs.some((a) => isBlockedAddress(a.address));
  } catch {
    return false;
  }
}

/**
 * Render a JS-heavy page in headless Chromium: wait for network idle, scroll to trigger lazy
 * images, expand obvious "show more" toggles. Every request the page makes passes the SSRF guard.
 * Checks that need a person (CAPTCHAs, sliders, logins) are never solved or bypassed.
 */
export async function renderWithBrowser(
  url: string,
  policy: UrlPolicy,
  timeoutMs = 25_000,
): Promise<BrowserResult> {
  let chromium: typeof import("playwright").chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    throw new BrowserUnavailableError("Playwright is not installed.");
  }
  const { browser, system } = await launch(chromium);
  try {
    const context = await browser.newContext({
      // A full browser states its own version; the bundled headless build gets a normal one.
      ...(system ? {} : { userAgent: BROWSER_USER_AGENT }),
      locale: "en-US",
      viewport: { width: 1280, height: 1600 },
      javaScriptEnabled: true,
      serviceWorkers: "block",
    });
    await context.route("**/*", async (route) => {
      const req = route.request();
      const type = req.resourceType();
      if (type === "media" || type === "font" || type === "websocket") return route.abort();
      if (!(await requestAllowed(req.url(), policy))) return route.abort("blockedbyclient");
      return route.continue();
    });
    const page = await context.newPage();
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    // Re-check every hop of the navigation's redirect chain (redirects aren't routed individually).
    for (let r = resp?.request() ?? null; r; r = r.redirectedFrom()) {
      if (!(await requestAllowed(r.url(), policy))) {
        throw new Error("The page redirected to a private or reserved address.");
      }
    }
    if (!(await requestAllowed(page.url(), policy))) {
      throw new Error("The page redirected to a private or reserved address.");
    }
    await page
      .waitForLoadState("networkidle", { timeout: Math.min(10_000, timeoutMs) })
      .catch(() => undefined);
    // Many shops show a short automatic check that a real browser passes by itself. Give it time
    // to finish; a check that asks a person to do something is left alone and reported.
    const walled = async () => {
      const html = await page.content().catch(() => "");
      const text = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
      return detectWalls(html, 200, text).some(isBlockingWarning);
    };
    for (const end = Date.now() + CHALLENGE_WAIT_MS; Date.now() < end && (await walled());) {
      await page.waitForTimeout(1500);
      await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => undefined);
    }
    // Scroll to trigger lazy-loaded images.
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 1200);
      await page.waitForTimeout(250);
    }
    // Expand obvious "show more" toggles (buttons/links only, at most 5).
    const toggles = page.locator("button, a[role=button], summary");
    const count = Math.min(await toggles.count(), 80);
    let clicked = 0;
    for (let i = 0; i < count && clicked < 5; i++) {
      const el = toggles.nth(i);
      const text = ((await el.textContent().catch(() => "")) ?? "").trim();
      if (text.length < 40 && SHOW_MORE.test(text) && (await el.isVisible().catch(() => false))) {
        await el.click({ timeout: 1500, noWaitAfter: true }).catch(() => undefined);
        clicked++;
      }
    }
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => undefined);
    await page.evaluate(() => window.scrollTo(0, 0));
    const html = await page.content();
    const screenshot = await page
      .screenshot({ type: "jpeg", quality: 70, fullPage: false })
      .catch(() => null);
    return { html, finalUrl: page.url(), status: resp?.status() ?? 0, screenshot };
  } finally {
    await browser.close().catch(() => undefined);
  }
}
