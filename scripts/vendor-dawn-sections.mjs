// Adds section schemas from an unpacked copy of Dawn to src/lib/export/dawn/dawn-schema.json.
// Usage: node scripts/vendor-dawn-sections.mjs <path-to-dawn> <section> [<section>…]
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [dawnDir, ...names] = process.argv.slice(2);
if (!dawnDir || !names.length) {
  console.error("Usage: node scripts/vendor-dawn-sections.mjs <path-to-dawn> <section>…");
  process.exit(1);
}
const target = path.resolve("src/lib/export/dawn/dawn-schema.json");
const data = JSON.parse(readFileSync(target, "utf8"));

const setting = (s) => {
  const out = { id: s.id, type: s.type };
  if (s.options) out.options = s.options.map((o) => o.value);
  for (const k of ["min", "max", "step"]) if (s[k] != null) out[k] = s[k];
  return out;
};
const settings = (list) => (list ?? []).filter((s) => s.id).map(setting);

for (const name of names) {
  const src = readFileSync(path.join(dawnDir, "sections", `${name}.liquid`), "utf8");
  const m = src.match(/{%-?\s*schema\s*-?%}([\s\S]*?){%-?\s*endschema\s*-?%}/);
  if (!m) throw new Error(`${name}: no schema`);
  const schema = JSON.parse(m[1]);
  data.sections[name] = {
    max_blocks: schema.max_blocks ?? null,
    settings: settings(schema.settings),
    blocks: (schema.blocks ?? [])
      .filter((b) => b.type !== "@app")
      .map((b) => ({ type: b.type, limit: b.limit ?? null, settings: settings(b.settings) })),
  };
  console.log(`vendored ${name}`);
}
data.sections = Object.fromEntries(
  Object.entries(data.sections).sort(([a], [b]) => a.localeCompare(b)),
);
writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`);
