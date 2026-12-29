import "server-only";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";
import { dataDir, env } from "@/lib/config";
import { log } from "@/lib/log";
import { toHandle } from "@/lib/listing/text";
import { DEFAULT_DAWN_SOURCE } from "@/lib/shopify/push";

const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_THEME_BYTES = 50 * 1024 * 1024;
/** Folders a Shopify theme ZIP may contain; anything else in the archive is left out. */
const THEME_DIRS = new Set([
  "assets",
  "blocks",
  "config",
  "layout",
  "locales",
  "sections",
  "snippets",
  "templates",
]);

export function themeZipName(storeName: string) {
  return `${toHandle(storeName, 40) || "store"}-theme.zip`;
}

/** The Dawn archive, downloaded once and kept in the data folder's cache. */
async function dawnArchive(source: string): Promise<Buffer> {
  if (source.startsWith("file:")) return readFile(fileURLToPath(source));
  const dir = dataDir("cache", "themes");
  const file = path.join(
    dir,
    `${createHash("sha256").update(source).digest("hex").slice(0, 16)}.zip`,
  );
  const cached = await readFile(file).catch(() => null);
  if (cached) return cached;
  const res = await fetch(source, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Theme download failed (HTTP ${res.status})`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_THEME_BYTES) throw new Error("Theme archive is too large");
  await mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
  return data;
}

/**
 * Put `files` into a copy of Dawn and return it as a ZIP that Shopify's "Upload zip file"
 * accepts: theme folders at the top level (GitHub's archive nests them in one folder), with our
 * templates, settings and sections replacing Dawn's.
 */
export function overlayTheme(archive: Buffer, files: Record<string, string>): Buffer {
  const src = new AdmZip(archive);
  const out = new AdmZip();
  const names = src
    .getEntries()
    .filter((e) => !e.isDirectory)
    .map((e) => e.entryName);
  // Strip the single wrapping folder when every file sits inside one.
  const roots = new Set(names.map((n) => n.split("/")[0]));
  const prefix = roots.size === 1 && !THEME_DIRS.has([...roots][0]!) ? `${[...roots][0]}/` : "";
  let kept = 0;
  for (const entry of src.getEntries()) {
    if (entry.isDirectory || !entry.entryName.startsWith(prefix)) continue;
    const name = entry.entryName.slice(prefix.length);
    if (!THEME_DIRS.has(name.split("/")[0]!) || name.includes("..")) continue;
    if (name in files) continue;
    out.addFile(name, entry.getData());
    kept += 1;
  }
  if (!kept || !names.some((n) => n.endsWith("layout/theme.liquid")))
    throw new Error("The theme archive doesn't look like a Shopify theme");
  for (const [name, text] of Object.entries(files)) out.addFile(name, Buffer.from(text, "utf8"));
  return out.toBuffer();
}

/**
 * A complete, branded theme the merchant uploads in Online Store → Themes → Add theme →
 * Upload zip file. Returns null when Dawn can't be fetched (offline), so exports still work.
 */
export async function buildThemeZip(input: {
  files: Record<string, string>;
  storeName: string;
  source?: string;
}): Promise<Buffer | null> {
  const source = input.source ?? env().SHOPIFY_THEME_SOURCE_URL ?? DEFAULT_DAWN_SOURCE;
  try {
    return overlayTheme(await dawnArchive(source), input.files);
  } catch (err) {
    log.warn("theme.zip_failed", { source, error: err });
    return null;
  }
}
