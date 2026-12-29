import { readFileSync } from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { validateProductCsv } from "@/lib/export/csv-validate";
import { validateDawnTheme } from "@/lib/export/theme";

/**
 * Fixture product → store → ZIP, through the real UI in fixture AI mode (no API keys needed).
 * Covers spec acceptance: URL pipeline with no manual steps, photos-only store with
 * [CONFIRM] markers, a ZIP with every Section 8 file whose CSV re-validates, and the UI at
 * 375/768/1440 px plus keyboard use.
 */

const FIXTURE_URL = "http://127.0.0.1:4555/product.html";
const PHOTOS = [1, 2, 3].map((n) =>
  path.join(__dirname, "..", "fixtures", "site", "images", `dripper-${n}.jpg`),
);
const SECTION_8 = [
  "README-IMPORT-STEPS.md",
  "products/products.csv",
  "products/product.json",
  "products/description.html",
  "products/image-mapping.csv",
  "collections/collections.json",
  "navigation/menus.json",
  "theme/templates/index.json",
  "theme/templates/product.json",
  "theme/sections/storeforge-hero.liquid",
  "theme/config/settings_data.json",
  "theme/sections/header-group.json",
  "theme/sections/footer-group.json",
  "theme/assets/logo.svg",
  "brand/brand-kit.json",
  "brand/brand-guide.md",
  "legal/placeholders-to-fill.md",
  "validation-report.json",
  ...[
    "about-us",
    "contact",
    "faq",
    "shipping-policy",
    "refund-policy",
    "privacy-policy",
    "terms-of-service",
  ].map((h) => `pages/${h}.html`),
];

interface ProjectJson {
  project: {
    id: string;
    listing: {
      handle: string;
      descriptionHtml: string;
      variants: Record<string, unknown>[];
    } | null;
    content: { pages: unknown[] } | null;
  };
  jobs: { type: string; status: string; error: string | null }[];
  assets: { discarded: boolean }[];
  preflight: { items: { id: string; status: string; detail: string }[] };
}

const projectId = async (page: Page) => {
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}/);
  return page.url().match(/projects\/([0-9a-f-]{36})/)![1]!;
};

/** The longer route: an empty project that opens on Step 1 (photos, extra links, context). */
async function createEmptyProject(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Start with photos or more options instead" }).click();
  return projectId(page);
}

async function project(request: APIRequestContext, id: string): Promise<ProjectJson> {
  const res = await request.get(`/api/projects/${id}`);
  expect(res.ok()).toBe(true);
  return (await res.json()) as ProjectJson;
}

async function waitForJob(request: APIRequestContext, id: string, type: string) {
  await expect
    .poll(
      async () => {
        const job = (await project(request, id)).jobs.find((j) => j.type === type);
        if (job?.status === "failed") throw new Error(`${type} failed: ${job.error}`);
        return job?.status;
      },
      { timeout: 200_000, intervals: [1000] },
    )
    .toBe("succeeded");
}

function checkZip(buf: Buffer, handle: string, format: "current" | "legacy" = "current") {
  const zip = new AdmZip(buf);
  const names = zip.getEntries().map((e) => e.entryName);
  for (const f of SECTION_8) expect(names, f).toContain(f);
  // The whole theme as one file to upload in Shopify admin.
  const themeZip = names.find((n) => /^[a-z0-9-]+-theme\.zip$/.test(n));
  expect(themeZip, "theme zip").toBeTruthy();
  const themeNames = new AdmZip(zip.readFile(themeZip!)!).getEntries().map((e) => e.entryName);
  for (const f of ["layout/theme.liquid", "templates/product.json", "config/settings_data.json"])
    expect(themeNames, f).toContain(f);
  for (const n of [1, 2, 3]) expect(names).toContain(`products/images/${handle}-${n}.webp`);
  const csv = zip.readAsText("products/products.csv");
  const check = validateProductCsv(csv, format);
  expect(check.issues.filter((i) => i.level === "error")).toEqual([]);
  expect(check.ok).toBe(true);
  const theme = Object.fromEntries(
    names
      .filter((n) => n.startsWith("theme/") && n.endsWith(".json"))
      .map((n) => [n.slice("theme/".length), zip.readAsText(n)]),
  );
  expect(validateDawnTheme(theme)).toEqual({ ok: true, issues: [] });
  const report = JSON.parse(zip.readAsText("validation-report.json")) as { ok: boolean };
  expect(report.ok).toBe(true);
}

test.describe.serial("fixture product to Shopify bundle", () => {
  let urlProjectId = "";

  test("URL only: generates the whole store and a valid ZIP with no manual steps", async ({
    page,
    request,
  }) => {
    // One form on the home page: paste the link, confirm rights, build.
    await page.goto("/");
    await page.getByRole("button", { name: "Build my store" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Paste the full product link" }),
    ).toBeVisible();
    await page.getByLabel("Product link").fill(FIXTURE_URL);
    await page.getByLabel(/I have the right to use this product/).click();
    await page.getByRole("button", { name: "Build my store" }).click();
    urlProjectId = await projectId(page);
    await expect(page.getByRole("heading", { name: "Building your store" })).toBeVisible();
    await waitForJob(request, urlProjectId, "pipeline");
    // The finished store opens by itself on the last step.
    await expect(page).toHaveURL(/step=export/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Pre-flight checklist" })).toBeVisible();

    const view = await project(request, urlProjectId);
    expect(view.project.listing).not.toBeNull();
    expect(view.project.content?.pages).toHaveLength(7);
    expect(view.assets.filter((a) => !a.discarded).length).toBeGreaterThanOrEqual(3);

    await page.goto(`/projects/${urlProjectId}?step=export`);
    await expect(page.getByRole("heading", { name: "Pre-flight checklist" })).toBeVisible();
    const preview = page.locator('[data-slot="card"]', {
      has: page.getByText("Preview your store", { exact: true }),
    });
    await expect(preview.getByRole("tab", { name: "Product page" })).toBeVisible();
    await page.getByRole("button", { name: "Full screen" }).click();
    const dialog = page.getByRole("dialog", { name: "Store preview" });
    await dialog.getByRole("tab", { name: "Product page" }).click();
    await expect(dialog.getByRole("tab", { name: "Product page" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // The store is clickable like a real site: menus open pages, and back works.
    await dialog
      .getByRole("navigation", { name: "Store main menu" })
      .getByRole("button", { name: "About" })
      .click();
    await expect(dialog.getByRole("heading", { name: "About us" })).toBeVisible();
    await expect(dialog.getByLabel("Page address")).toContainText("/pages/about-us");
    await dialog.getByRole("button", { name: "Refund policy" }).click();
    await expect(dialog.getByLabel("Page address")).toContainText("/policies/refund-policy");
    await dialog.getByRole("button", { name: "Back", exact: true }).click();
    await expect(dialog.getByLabel("Page address")).toContainText("/pages/about-us");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Reachable from the header on any step, and on its own page.
    await page.goto(`/projects/${urlProjectId}?step=brand`);
    await page.getByRole("button", { name: "Preview store" }).click();
    await expect(
      page.getByRole("dialog", { name: "Store preview" }).getByTestId("storefront-preview"),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto(`/projects/${urlProjectId}/preview?path=/pages/contact`);
    await expect(page.getByRole("heading", { name: "Contact", level: 2 })).toBeVisible();
    await page.getByRole("button", { name: /home$/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`/projects/${urlProjectId}/preview$`));
    await page.goto(`/projects/${urlProjectId}?step=export`);
    await expect(
      page.getByText("doesn't verify supplier reliability, product safety, or regulatory"),
    ).toBeVisible();

    // One short form fills the blanks every store has, in every page and policy at once.
    const before = await project(request, urlProjectId);
    expect(before.preflight.items.find((i) => i.id === "placeholders")!.status).toBe("fail");
    await page.getByLabel("Support email").fill("help@fieldcoffee.example");
    await page.getByRole("button", { name: /Use common terms/ }).click();
    await page.getByRole("button", { name: "Save and fill in my store" }).click();
    await expect
      .poll(async () => JSON.stringify((await project(request, urlProjectId)).project.content))
      .toContain("help@fieldcoffee.example");

    await page.getByRole("button", { name: "Build my download" }).click();
    const download = page.getByRole("link", { name: "Download" }).first();
    await expect(download).toBeVisible({ timeout: 120_000 });
    await expect(page.getByText(/is ready to import/)).toBeVisible();
    const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
    const buf = readFileSync((await file.path())!);
    checkZip(buf, view.project.listing!.handle);
  });

  test("3 photos and no URL: a complete store with [CONFIRM] markers", async ({
    page,
    request,
  }) => {
    const id = await createEmptyProject(page);
    await page.locator('input[type="file"]').setInputFiles(PHOTOS);
    await expect(page.getByRole("button", { name: "Remove image 3" })).toBeVisible({
      timeout: 60_000,
    });
    await page.getByText("I have the right to use these images").click();
    await page.getByRole("button", { name: "Save & generate my store" }).click();
    await waitForJob(request, id, "pipeline");

    const view = await project(request, id);
    const listing = view.project.listing!;
    expect(listing.descriptionHtml).toContain("[CONFIRM:");
    expect(view.project.content?.pages).toHaveLength(7);

    // With no cost or market price StoreForge doesn't invent one: the pre-flight asks for it.
    const required = view.preflight.items.find((i) => i.id === "required")!;
    expect(required.status).toBe("fail");
    expect(required.detail).toContain("price");
    const priced = await request.patch(`/api/projects/${id}`, {
      data: {
        listing: { ...listing, variants: listing.variants.map((v) => ({ ...v, price: 24 })) },
      },
    });
    expect(priced.ok()).toBe(true);

    const res = await request.post(`/api/projects/${id}/export/bundle`, {
      data: { imageMode: "upload_after", csvFormat: "legacy" },
    });
    expect(res.status()).toBe(202);
    await waitForJob(request, id, "export_bundle");
    const exportId = (
      (await (await request.get(`/api/projects/${id}`)).json()) as {
        exports: { id: string; type: string }[];
      }
    ).exports.find((e) => e.type === "bundle")!.id;
    const zip = await request.get(`/api/exports/${exportId}/download`);
    expect(zip.ok()).toBe(true);
    const buf = Buffer.from(await zip.body());
    expect(new AdmZip(buf).readAsText("products/products.csv")).toMatch(
      /^Handle,Title,Body \(HTML\)/,
    );
    checkZip(buf, listing.handle, "legacy");
  });

  test("a site that blocks the app: asks for a screenshot and carries on", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    await page.getByLabel("Product link").fill("http://127.0.0.1:4555/blocked");
    await page.getByLabel(/I have the right to use this product/).click();
    await page.getByRole("button", { name: "Build my store" }).click();
    const id = await projectId(page);
    await expect(page.getByRole("heading", { name: /Send a screenshot instead/ })).toBeVisible({
      timeout: 90_000,
    });
    await expect(page.getByText(/asked for a human check/)).toBeVisible();
    // Only the request shows, not the whole Step 1 form.
    await expect(page.getByLabel("Primary product URL")).toBeHidden();
    await page.getByLabel("Screenshot of the product page").setInputFiles(PHOTOS[0]!);
    // The build restarts by itself and the finished store opens.
    await expect(page).toHaveURL(/step=export/, { timeout: 120_000 });
    const view = await project(request, id);
    expect(view.project.listing).not.toBeNull();
    expect(view.assets.filter((a) => !a.discarded)).toHaveLength(1);
  });

  test("every step fits 375, 768 and 1440 px without sideways scrolling", async ({ page }) => {
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const step of ["input", "analysis", "brand", "listing", "images", "content", "export"]) {
        await page.goto(`/projects/${urlProjectId}?step=${step}`);
        await expect(page.locator("main h1").first()).toBeVisible();
        await page.waitForTimeout(300);
        const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scroll, `${step} at ${width}px`).toBeLessThanOrEqual(width);
      }
    }
  });

  test("works from the keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    // Tab reaches the product link, Space ticks the rights box and Enter on the button starts the build.
    const link = page.getByLabel("Product link");
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press("Tab");
      if (await link.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(link).toBeFocused();
    await page.keyboard.type(FIXTURE_URL);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Build my store" })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/projects\//);

    // The stepper is reachable with Tab and moves between steps with Enter.
    await page.goto(`/projects/${urlProjectId}?step=input`);
    await expect(page.locator("main h1").first()).toBeVisible();
    const exportStep = page.getByRole("button", { name: /Export/ }).first();
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      if (await exportStep.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(exportStep).toBeFocused();
    const outline = await exportStep.evaluate((el) => {
      const s = getComputedStyle(el);
      return `${s.outlineStyle} ${s.boxShadow}`;
    });
    expect(outline).not.toBe("none none");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/step=export/);
    await expect(page.getByRole("heading", { name: "Pre-flight checklist" })).toBeVisible();
  });
});
