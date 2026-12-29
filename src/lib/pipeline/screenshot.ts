import "server-only";
import sharp from "sharp";
import { z } from "zod";
import { SCREENSHOT_SYSTEM } from "@/lib/ai/prompts/scrape-fallback";
import { callStructured } from "@/lib/ai/structured";
import { isAiConfigured } from "@/lib/config";
import { getProject, updateProject } from "@/lib/db/projects";
import { UserFacingError } from "@/lib/errors";
import { ingestImage } from "@/lib/images/ingest";
import { log } from "@/lib/log";
import { SourceExtraction } from "@/lib/schemas";

export const MAX_SCREENSHOTS = 4;
/** A cropped product photo smaller than this isn't worth keeping; the whole screenshot is used. */
const MIN_CROP_SIDE = 300;

const Box = z.object({
  left: z.number().min(0).max(1),
  top: z.number().min(0).max(1),
  width: z.number().min(0).max(1),
  height: z.number().min(0).max(1),
});

const ScreenshotOutput = z.object({
  isProductPage: z.boolean(),
  title: z.string().max(300).nullable(),
  description: z.string().max(2000).nullable(),
  price: z.number().nonnegative().nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  brand: z.string().max(120).nullable(),
  options: z.array(z.object({ name: z.string(), values: z.array(z.string()).min(1) })).max(3),
  specs: z.array(z.object({ key: z.string(), value: z.string() })).max(40),
  shippingInfo: z.string().max(500).nullable(),
  /** Where the main product photo sits in the screenshot, as fractions of its width and height. */
  photo: Box.nullable(),
});
type ScreenshotOutput = z.infer<typeof ScreenshotOutput>;

const NOTHING: ScreenshotOutput = {
  isProductPage: false,
  title: null,
  description: null,
  price: null,
  currency: null,
  brand: null,
  options: [],
  specs: [],
  shippingInfo: null,
  photo: null,
};

/** Pixel rectangle for the product photo, or null when the box is missing or too small to use. */
export function cropRect(
  box: z.infer<typeof Box> | null,
  width: number,
  height: number,
): { left: number; top: number; width: number; height: number } | null {
  if (!box) return null;
  const left = Math.max(0, Math.round(box.left * width));
  const top = Math.max(0, Math.round(box.top * height));
  const w = Math.min(width - left, Math.round(box.width * width));
  const h = Math.min(height - top, Math.round(box.height * height));
  if (w < MIN_CROP_SIDE || h < MIN_CROP_SIDE) return null;
  return { left, top, width: w, height: h };
}

async function readOne(projectId: string, image: Buffer): Promise<ScreenshotOutput> {
  if (!isAiConfigured()) return NOTHING;
  const forModel = await sharp(image, { limitInputPixels: 100_000_000 })
    .rotate()
    .resize({ width: 1568, height: 1568, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  return callStructured({
    task: "readScreenshot",
    projectId,
    system: SCREENSHOT_SYSTEM,
    content: [
      {
        type: "image" as const,
        source: {
          type: "base64" as const,
          media_type: "image/jpeg" as const,
          data: forModel.toString("base64"),
        },
      },
      { type: "text", text: "Extract the product data from this screenshot." },
    ],
    schema: ScreenshotOutput,
    toolName: "record_screenshot_product",
    toolDescription: "Record the product fields visible in the screenshot.",
    maxTokens: 4000,
    effort: "low",
    // Offline mode has no model to read the picture, so it reports nothing rather than inventing data.
    fixture: () => NOTHING,
  });
}

export interface ScreenshotResult {
  /** True when product details were read from at least one screenshot. */
  read: boolean;
  title: string | null;
  photos: number;
}

/**
 * The route for sites that won't let the app in: the merchant sends a screenshot of the product
 * page, the AI reads the details off it, and the product photo is cut out of it. The result is
 * stored like a page read, so the build carries on as if the link had worked.
 */
export async function readScreenshots(
  projectId: string,
  files: { name: string; buffer: Buffer }[],
): Promise<ScreenshotResult> {
  const project = await getProject(projectId);
  let merged: ScreenshotOutput = NOTHING;
  let photos = 0;
  for (const [i, file] of files.entries()) {
    let upright: Buffer;
    let meta: { width: number; height: number };
    try {
      const r = await sharp(file.buffer, { limitInputPixels: 100_000_000 })
        .rotate()
        .png()
        .toBuffer({ resolveWithObject: true });
      upright = r.data;
      meta = { width: r.info.width, height: r.info.height };
    } catch {
      throw new UserFacingError(`${file.name} isn't an image we can open. Use PNG or JPG.`);
    }
    let out = NOTHING;
    try {
      out = await readOne(projectId, upright);
    } catch (err) {
      log.warn("screenshot.read_failed", { projectId, error: err });
    }
    if (!merged.title && (out.title || out.isProductPage)) merged = { ...out };
    else if (out.title || out.isProductPage) {
      merged = {
        ...merged,
        description: merged.description ?? out.description,
        price: merged.price ?? out.price,
        currency: merged.currency ?? out.currency,
        brand: merged.brand ?? out.brand,
        options: merged.options.length ? merged.options : out.options,
        specs: [...merged.specs, ...out.specs].slice(0, 40),
        shippingInfo: merged.shippingInfo ?? out.shippingInfo,
      };
    }
    // The product photo cut out of the screenshot; the whole screenshot when it can't be found.
    const rect = cropRect(out.photo, meta.width, meta.height);
    const photo = rect ? await sharp(upright).extract(rect).png().toBuffer() : upright;
    try {
      await ingestImage(projectId, photo, {
        origin: "upload",
        fileName: `product-from-screenshot-${i + 1}.png`,
      });
      photos++;
    } catch (err) {
      if (!(err instanceof UserFacingError)) throw err;
      if (files.length === 1) throw err;
    }
  }

  const url = project.inputs.urls[0] ?? "";
  let domain = "";
  try {
    domain = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    domain = "";
  }
  const read = Boolean(merged.title);
  if (read) {
    const extraction = SourceExtraction.parse({
      url: url || "screenshot",
      finalUrl: url || null,
      sourceDomain: domain,
      fetchMethod: "screenshot",
      fetchedAt: new Date().toISOString(),
      title: merged.title,
      description: merged.description,
      price:
        merged.price != null ? { amount: merged.price, currency: merged.currency ?? "USD" } : null,
      brand: merged.brand,
      options: merged.options,
      specs: Object.fromEntries(merged.specs.map((s) => [s.key, s.value])),
      shippingInfo: merged.shippingInfo,
      rawText: [merged.title, merged.description].filter(Boolean).join("\n"),
      warnings: [
        {
          code: "from_screenshot",
          message: "These details were read from your screenshot. Double-check them.",
        },
      ],
    });
    await updateProject(projectId, {
      extractions: [
        extraction,
        ...project.extractions.filter((e) => e.fetchMethod !== "screenshot"),
      ],
      changed: ["input"],
    });
  }
  if (photos) {
    await updateProject(projectId, {
      changed: ["input"],
      steps: { input: { status: "ready", updatedAt: new Date().toISOString(), error: null } },
    });
  }
  return { read, title: merged.title, photos };
}
