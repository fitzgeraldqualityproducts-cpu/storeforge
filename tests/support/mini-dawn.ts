import { mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import AdmZip from "adm-zip";

/**
 * A tiny stand-in for Dawn's GitHub archive, so theme ZIPs build in tests without the network.
 * Returns the file URL to use as SHOPIFY_THEME_SOURCE_URL.
 */
export function writeMiniDawn(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const dawn = new AdmZip();
  for (const [name, body] of Object.entries({
    "dawn-16.0.0/README.md": "# Dawn",
    "dawn-16.0.0/layout/theme.liquid": "<html>{{ content_for_layout }}</html>",
    "dawn-16.0.0/templates/index.json": '{"sections":{},"order":[]}',
    "dawn-16.0.0/sections/header.liquid": "<header></header>",
    "dawn-16.0.0/config/settings_schema.json": "[]",
  }))
    dawn.addFile(name, Buffer.from(body));
  const file = path.join(dir, "dawn.zip");
  dawn.writeZip(file);
  return pathToFileURL(file).href;
}
