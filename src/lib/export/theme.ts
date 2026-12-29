import { shopperReady } from "@/lib/content/structure";
import { contrastRatio } from "@/lib/brand/contrast";
import { themeHandle } from "@/lib/brand/fonts";
import type {
  BrandKit,
  HomepageSection,
  Palette,
  ProductListing,
  StoreContent,
} from "@/lib/schemas";
import dawn from "./dawn/dawn-schema.json";
import {
  HERO_SECTION_FILE,
  HERO_SECTION_LIQUID,
  HERO_SECTION_SCHEMA,
  HERO_SECTION_TYPE,
} from "./dawn/storeforge-hero";

/**
 * Dawn theme files built from the brand kit and store content. Setting ids, select options and
 * ranges come from Dawn's own section schemas (vendored in ./dawn, see DAWN-LICENSE.md), and
 * `validateDawnTheme` checks every generated value against them.
 */

export const DAWN_VERSION = dawn.themeVersion;

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
interface SectionJson {
  type: string;
  settings: Record<string, Json>;
  blocks?: Record<string, { type: string; settings: Record<string, Json> }>;
  block_order?: string[];
  disabled?: boolean;
}
export interface TemplateJson {
  name?: string;
  type?: string;
  sections: Record<string, SectionJson>;
  order: string[];
}

export interface DawnTheme {
  "templates/index.json": TemplateJson;
  "templates/product.json": TemplateJson;
  "config/settings_data.json": { current: Record<string, Json> };
  "sections/header-group.json": TemplateJson;
  "sections/footer-group.json": TemplateJson;
  /** The product hero section (Liquid source, not JSON). */
  "sections/storeforge-hero.liquid": string;
}

/** Every theme file as the text that goes into the theme (JSON pretty-printed, Liquid as is). */
export function serializeTheme(theme: DawnTheme): Record<string, string> {
  return Object.fromEntries(
    Object.entries(theme).map(([name, value]) => [
      name,
      typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`,
    ]),
  );
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Dawn `richtext` settings must be wrapped in block tags. */
const rich = (s: string) => `<p>${esc(s)}</p>`;

/** Pick whichever of two colours reads better on `bg`. */
function readable(bg: string, a: string, b: string) {
  return contrastRatio(a, bg) >= contrastRatio(b, bg) ? a : b;
}

/** Five Dawn colour schemes from the brand palette. Button labels sit on the button colour. */
export function colorSchemes(p: Palette) {
  const scheme = (background: string, text: string, button: string, label: string) => ({
    settings: {
      background,
      background_gradient: "",
      text,
      button,
      button_label: label,
      secondary_button_label: text,
      shadow: p.text,
    },
  });
  const onPrimary = readable(p.primary, p.background, p.text);
  const onAccent = readable(p.accent, p.background, p.text);
  return {
    // 1: page default. 2: section/surface. 3: primary band. 4: inverse. 5: accent (sale badges).
    "scheme-1": scheme(p.background, p.text, p.primary, onPrimary),
    "scheme-2": scheme(p.surface, p.text, p.primary, onPrimary),
    "scheme-3": scheme(p.primary, onPrimary, onPrimary, p.primary),
    "scheme-4": scheme(p.text, p.background, p.background, p.text),
    "scheme-5": scheme(p.accent, onAccent, onAccent, p.accent),
  };
}

type Section<T extends HomepageSection["type"]> = Extract<HomepageSection, { type: T }>;

function multicolumn(
  heading: string,
  items: { title: string; text: string }[],
  opts: { centered: boolean; scheme: string },
): SectionJson {
  const blocks: NonNullable<SectionJson["blocks"]> = {};
  items.forEach((it, i) => {
    blocks[`column_${i + 1}`] = {
      type: "column",
      settings: {
        title: esc(it.title),
        text: it.text ? rich(it.text) : "",
        link_label: "",
        link: "",
      },
    };
  });
  return {
    type: "multicolumn",
    settings: {
      title: esc(heading),
      heading_size: "h1",
      image_width: "third",
      image_ratio: "adapt",
      button_label: "",
      button_link: "",
      columns_desktop: Math.min(6, Math.max(1, items.length)),
      column_alignment: opts.centered ? "center" : "left",
      background_style: opts.centered ? "none" : "primary",
      color_scheme: opts.scheme,
      columns_mobile: opts.centered ? "2" : "1",
      swipe_on_mobile: false,
      padding_top: 36,
      padding_bottom: 36,
    },
    blocks,
    block_order: Object.keys(blocks),
  };
}

const benefitsSection = (s: Section<"benefits">) =>
  multicolumn(
    s.heading,
    s.items.map((b) => ({ title: b.title, text: b.text })),
    { centered: false, scheme: "scheme-1" },
  );

const trustSection = (s: Section<"trust_badges">) =>
  multicolumn(
    s.heading,
    s.badges.map((b) => ({ title: b.label, text: "" })),
    { centered: true, scheme: "scheme-1" },
  );

function faqSection(s: Section<"faq">): SectionJson {
  const blocks: NonNullable<SectionJson["blocks"]> = {};
  s.items.forEach((f, i) => {
    blocks[`question_${i + 1}`] = {
      type: "collapsible_row",
      settings: {
        heading: f.question,
        icon: "question_mark",
        row_content: rich(f.answer),
        page: "",
      },
    };
  });
  return {
    type: "collapsible-content",
    settings: {
      caption: "",
      heading: esc(s.heading),
      heading_size: "h1",
      heading_alignment: "center",
      layout: "none",
      container_color_scheme: "scheme-2",
      color_scheme: "scheme-1",
      open_first_collapsible_row: false,
      image_ratio: "adapt",
      desktop_layout: "image_second",
      padding_top: 36,
      padding_bottom: 36,
    },
    blocks,
    block_order: Object.keys(blocks),
  };
}

/** Dawn's icon names for the trust row under the buy button. */
const TRUST_ICON: Record<string, string> = {
  truck: "truck",
  shield: "check_mark",
  return: "return",
  lock: "lock",
  leaf: "leaf",
  heart: "heart",
};

/**
 * Product page: buy box with a trust row and shipping/returns answers right under the button
 * (where shoppers hesitate), then the benefits and the full FAQ so nobody has to leave the
 * page to get an answer.
 */
export function buildProductTemplate(raw: StoreContent): TemplateJson {
  const content = shopperReady(raw);
  const find = <T extends HomepageSection["type"]>(type: T) =>
    content.homepageSections.find((s): s is Section<T> => s.type === type);
  const trust = find("trust_badges");
  const benefits = find("benefits");
  const faq = find("faq");

  const blocks: NonNullable<SectionJson["blocks"]> = {
    vendor: {
      type: "text",
      settings: { text: "{{ product.vendor }}", text_style: "uppercase" },
    },
    title: { type: "title", settings: {} },
    price: { type: "price", settings: {} },
    variant_picker: {
      type: "variant_picker",
      settings: { picker_type: "button", swatch_shape: "circle" },
    },
    quantity_selector: { type: "quantity_selector", settings: {} },
    buy_buttons: {
      type: "buy_buttons",
      settings: { show_dynamic_checkout: true, show_gift_card_recipient: false },
    },
  };
  const badges = trust?.badges.slice(0, 3) ?? [];
  if (badges.length) {
    const at = (i: number) => badges[i];
    blocks.trust = {
      type: "icon-with-text",
      settings: {
        layout: "horizontal",
        icon_1: TRUST_ICON[at(0)?.icon ?? ""] ?? "check_mark",
        heading_1: esc(at(0)?.label ?? ""),
        icon_2: at(1) ? (TRUST_ICON[at(1)!.icon] ?? "check_mark") : "none",
        heading_2: esc(at(1)?.label ?? ""),
        icon_3: at(2) ? (TRUST_ICON[at(2)!.icon] ?? "check_mark") : "none",
        heading_3: esc(at(2)?.label ?? ""),
      },
    };
  }
  blocks.description = { type: "description", settings: {} };
  const answers: [string, string, RegExp][] = [
    ["shipping", "truck", /\b(ship|shipping|deliver|delivery|arrive)/i],
    ["returns", "return", /\b(return|refund|exchange|money back)/i],
  ];
  for (const [id, icon, re] of answers) {
    const hits = (faq?.items ?? []).filter((f) => re.test(f.question)).slice(0, 3);
    if (!hits.length) continue;
    blocks[id] = {
      type: "collapsible_tab",
      settings: {
        heading: id === "shipping" ? "Shipping" : "Returns",
        icon,
        content: hits
          .map((f) =>
            hits.length > 1
              ? `<p><strong>${esc(f.question)}</strong><br>${esc(f.answer)}</p>`
              : rich(f.answer),
          )
          .join(""),
        page: "",
      },
    };
  }

  const sections: Record<string, SectionJson> = {
    main: {
      type: "main-product",
      settings: {
        enable_sticky_info: true,
        color_scheme: "scheme-1",
        media_position: "left",
        gallery_layout: "thumbnail_slider",
        media_size: "large",
        constrain_to_viewport: true,
        media_fit: "contain",
        image_zoom: "lightbox",
        mobile_thumbnails: "show",
        hide_variants: true,
        enable_video_looping: false,
        padding_top: 36,
        padding_bottom: 36,
      },
      blocks,
      block_order: Object.keys(blocks),
    },
  };
  const order = ["main"];
  if (benefits?.items.length) {
    sections.benefits = benefitsSection(benefits);
    order.push("benefits");
  }
  if (faq?.items.length) {
    sections.faq = faqSection(faq);
    order.push("faq");
  }
  sections["related-products"] = {
    type: "related-products",
    settings: {
      heading: "You may also like",
      heading_size: "h2",
      products_to_show: 4,
      columns_desktop: 4,
      color_scheme: "scheme-1",
      image_ratio: "square",
      image_shape: "default",
      show_secondary_image: true,
      show_vendor: false,
      show_rating: false,
      columns_mobile: "2",
      padding_top: 36,
      padding_bottom: 28,
    },
  };
  order.push("related-products");
  return { sections, order };
}

export function buildDawnTheme(input: {
  brand: BrandKit;
  content: StoreContent;
  listing: ProductListing | null;
}): DawnTheme {
  const { brand, listing } = input;
  // Shoppers never see an unfilled [PLACEHOLDER] on the storefront.
  const content = shopperReady(input.content);
  const productHandle = listing?.handle ?? null;
  const productLink = productHandle
    ? `shopify://products/${productHandle}`
    : "shopify://collections/all";
  const sections: Record<string, SectionJson> = {};
  const order: string[] = [];
  const put = (id: string, s: SectionJson) => {
    sections[id] = s;
    order.push(id);
  };

  for (const s of content.homepageSections) {
    switch (s.type) {
      case "hero":
        // The product's own main photo beside the headline (see dawn/storeforge-hero.ts).
        put("hero", {
          type: HERO_SECTION_TYPE,
          settings: {
            product: productHandle ?? "",
            heading: esc(s.headline),
            text: esc(s.subheadline),
            button_label: s.ctaLabel,
            button_link: productHandle ? "" : productLink,
            media_position: "right",
            color_scheme: "scheme-2",
            padding_top: 48,
            padding_bottom: 48,
          },
        });
        break;
      case "featured_product":
        put("featured_product", {
          type: "featured-product",
          settings: {
            product: productHandle ?? "",
            color_scheme: "scheme-1",
            secondary_background: false,
            media_size: "medium",
            constrain_to_viewport: true,
            media_fit: "contain",
            media_position: "left",
            image_zoom: "lightbox",
            hide_variants: false,
            enable_video_looping: false,
            padding_top: 36,
            padding_bottom: 36,
          },
          blocks: {
            title: { type: "title", settings: { heading_size: "h1" } },
            price: { type: "price", settings: {} },
            variant_picker: {
              type: "variant_picker",
              settings: { picker_type: "button", swatch_shape: "circle" },
            },
            buy_buttons: {
              type: "buy_buttons",
              settings: { show_dynamic_checkout: true, show_gift_card_recipient: false },
            },
          },
          block_order: ["title", "price", "variant_picker", "buy_buttons"],
        });
        break;
      case "benefits":
        put("benefits", benefitsSection(s));
        break;
      case "trust_badges":
        put("trust_badges", trustSection(s));
        break;
      case "social_proof":
        // Not exported: the placeholder note is for the merchant, not customers. Add a reviews
        // app block here once there are real reviews (see README-IMPORT-STEPS.md).
        break;
      case "faq":
        put("faq", faqSection(s));
        break;
      case "newsletter":
        put("newsletter", {
          type: "newsletter",
          settings: {
            color_scheme: "scheme-2",
            full_width: true,
            padding_top: 40,
            padding_bottom: 52,
          },
          blocks: {
            heading: { type: "heading", settings: { heading: esc(s.heading), heading_size: "h1" } },
            paragraph: { type: "paragraph", settings: { text: rich(s.text) } },
            email_form: { type: "email_form", settings: {} },
          },
          block_order: ["heading", "paragraph", "email_form"],
        });
        break;
      case "rich_text":
        put(`rich_text_${order.length}`, {
          type: "rich-text",
          settings: {
            desktop_content_position: "center",
            content_alignment: "center",
            color_scheme: "scheme-1",
            full_width: true,
            padding_top: 40,
            padding_bottom: 52,
          },
          blocks: {
            heading: { type: "heading", settings: { heading: esc(s.heading), heading_size: "h1" } },
            text: { type: "text", settings: { text: rich(s.text) } },
          },
          block_order: ["heading", "text"],
        });
        break;
    }
  }

  const palette = brand.palette;
  const social = content.settings.socialLinks;
  const current: Record<string, Json> = {
    ...(dawn.defaultPreset as Record<string, Json>),
    ...(palette ? { color_schemes: colorSchemes(palette) } : {}),
    ...(brand.fonts
      ? {
          type_header_font: themeHandle(brand.fonts.heading),
          type_body_font: themeHandle(brand.fonts.body),
        }
      : {}),
    // Dawn's shipped preset says "none", which its own schema doesn't list; use the default.
    animations_hover_elements: "default",
    logo_width: 140,
    social_facebook_link: social.facebook,
    social_instagram_link: social.instagram,
    social_youtube_link: social.youtube,
    social_tiktok_link: social.tiktok,
    social_pinterest_link: social.pinterest,
    brand_headline: esc(content.settings.tagline || brand.tagline || ""),
  };

  const header: TemplateJson = {
    name: "t:sections.header.name",
    type: "header",
    sections: {
      "announcement-bar": {
        type: "announcement-bar",
        settings: {
          auto_rotate: false,
          change_slides_speed: 5,
          color_scheme: "scheme-3",
          show_line_separator: false,
          show_social: false,
          enable_country_selector: false,
          enable_language_selector: false,
        },
        blocks: content.announcementBar
          ? {
              announcement: {
                type: "announcement",
                settings: { text: content.announcementBar, link: "" },
              },
            }
          : {},
        block_order: content.announcementBar ? ["announcement"] : [],
      },
      header: {
        type: "header",
        settings: {
          logo_position: "middle-left",
          mobile_logo_position: "center",
          menu: "main-menu",
          menu_type_desktop: "dropdown",
          sticky_header_type: "on-scroll-up",
          show_line_separator: true,
          color_scheme: "scheme-1",
          menu_color_scheme: "scheme-1",
          enable_country_selector: false,
          enable_language_selector: false,
          margin_bottom: 0,
          padding_top: 20,
          padding_bottom: 20,
        },
      },
    },
    order: ["announcement-bar", "header"],
  };

  const newsletter = content.homepageSections.find((s) => s.type === "newsletter");
  const footer: TemplateJson = {
    name: "t:sections.footer.name",
    type: "footer",
    sections: {
      footer: {
        type: "footer",
        settings: {
          color_scheme: "scheme-2",
          newsletter_enable: true,
          newsletter_heading: esc(
            newsletter?.type === "newsletter" ? newsletter.heading : "Subscribe to our emails",
          ),
          enable_follow_on_shop: true,
          show_social: true,
          enable_country_selector: false,
          enable_language_selector: false,
          payment_enable: true,
          show_policy: true,
          margin_top: 0,
          padding_top: 36,
          padding_bottom: 36,
        },
        blocks: {
          brand: { type: "brand_information", settings: { show_social: true } },
          links: { type: "link_list", settings: { heading: "Help", menu: "footer" } },
        },
        block_order: ["brand", "links"],
      },
    },
    order: ["footer"],
  };

  return {
    "templates/index.json": { sections, order },
    "templates/product.json": buildProductTemplate(content),
    "config/settings_data.json": { current },
    "sections/header-group.json": header,
    "sections/footer-group.json": footer,
    [HERO_SECTION_FILE]: HERO_SECTION_LIQUID,
  } as DawnTheme;
}

/* ------------------------------------------------------------------------------------------ */
/* Validation against Dawn's schemas                                                          */
/* ------------------------------------------------------------------------------------------ */

interface SettingDef {
  id: string;
  type: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
}
type SectionDef = {
  max_blocks: number | null;
  settings: SettingDef[];
  blocks: { type: string; limit: number | null; settings: SettingDef[] }[];
};
const SECTIONS: Record<string, SectionDef> = {
  ...(dawn.sections as Record<string, SectionDef>),
  // Our own hero section is checked against the schema it ships with.
  [HERO_SECTION_TYPE]: {
    max_blocks: 0,
    settings: HERO_SECTION_SCHEMA.settings.map((s) => ({
      id: s.id,
      type: s.type,
      options: "options" in s ? s.options?.map((o) => o.value) : undefined,
      min: "min" in s ? s.min : undefined,
      max: "max" in s ? s.max : undefined,
      step: "step" in s ? s.step : undefined,
    })),
    blocks: [],
  },
};
const HEX = /^#[0-9a-f]{6}$/i;
const SCHEMES = ["scheme-1", "scheme-2", "scheme-3", "scheme-4", "scheme-5"];

function checkSetting(
  def: SettingDef | undefined,
  id: string,
  value: Json,
  where: string,
): string[] {
  if (!def) return [`${where}: "${id}" isn't a setting in Dawn ${DAWN_VERSION}`];
  const p = `${where}.${id}`;
  switch (def.type) {
    case "checkbox":
      return typeof value === "boolean" ? [] : [`${p}: expected true/false`];
    case "range": {
      if (typeof value !== "number") return [`${p}: expected a number`];
      const errs: string[] = [];
      if (def.min != null && value < def.min) errs.push(`${p}: ${value} is below ${def.min}`);
      if (def.max != null && value > def.max) errs.push(`${p}: ${value} is above ${def.max}`);
      if (def.step && def.min != null && (value - def.min) % def.step !== 0)
        errs.push(`${p}: ${value} isn't a multiple of ${def.step} from ${def.min}`);
      return errs;
    }
    case "select":
      return typeof value === "string" && def.options?.includes(value)
        ? []
        : [`${p}: "${String(value)}" isn't one of ${def.options?.join(", ")}`];
    case "color_scheme":
      return typeof value === "string" && SCHEMES.includes(value)
        ? []
        : [`${p}: unknown colour scheme`];
    case "richtext":
      return typeof value === "string" && (value === "" || /^<(p|ul|ol|h[1-6])\b/.test(value))
        ? []
        : [`${p}: rich text must start with a block tag such as <p>`];
    case "inline_richtext":
      return typeof value === "string" && !/<\/?(p|div|ul|ol|li|h[1-6])\b/i.test(value)
        ? []
        : [`${p}: inline rich text can't contain block tags`];
    case "text":
    case "url":
    case "product":
    case "page":
    case "link_list":
    case "liquid":
      return typeof value === "string" ? [] : [`${p}: expected text`];
    default:
      return [];
  }
}

function checkSection(id: string, s: SectionJson, where: string): string[] {
  const def = SECTIONS[s.type];
  if (!def) return [`${where}.${id}: section type "${s.type}" isn't in Dawn ${DAWN_VERSION}`];
  const errs: string[] = [];
  for (const [k, v] of Object.entries(s.settings)) {
    errs.push(
      ...checkSetting(
        def.settings.find((d) => d.id === k),
        k,
        v,
        `${where}.${id}`,
      ),
    );
  }
  const blocks = s.blocks ?? {};
  const order = s.block_order ?? [];
  if (order.length !== Object.keys(blocks).length || order.some((b) => !(b in blocks)))
    errs.push(`${where}.${id}: block_order doesn't match blocks`);
  if (def.max_blocks != null && order.length > def.max_blocks)
    errs.push(`${where}.${id}: ${order.length} blocks; Dawn allows ${def.max_blocks}`);
  const counts = new Map<string, number>();
  for (const [bid, b] of Object.entries(blocks)) {
    const bdef = def.blocks.find((d) => d.type === b.type);
    if (!bdef) {
      errs.push(`${where}.${id}.${bid}: block type "${b.type}" isn't allowed in ${s.type}`);
      continue;
    }
    counts.set(b.type, (counts.get(b.type) ?? 0) + 1);
    if (bdef.limit != null && counts.get(b.type)! > bdef.limit)
      errs.push(`${where}.${id}: more than ${bdef.limit} "${b.type}" block(s)`);
    for (const [k, v] of Object.entries(b.settings)) {
      errs.push(
        ...checkSetting(
          bdef.settings.find((d) => d.id === k),
          k,
          v,
          `${where}.${id}.${bid}`,
        ),
      );
    }
  }
  return errs;
}

function checkTemplate(t: TemplateJson, where: string): string[] {
  const errs: string[] = [];
  if (!t || typeof t !== "object" || !t.sections || !Array.isArray(t.order))
    return [`${where}: needs "sections" and "order"`];
  if (t.order.length !== Object.keys(t.sections).length || t.order.some((o) => !(o in t.sections)))
    errs.push(`${where}: order doesn't match sections`);
  for (const [id, s] of Object.entries(t.sections)) errs.push(...checkSection(id, s, where));
  return errs;
}

/**
 * Parse each file from its serialized text (as written to the bundle) and check it against
 * Dawn's section and theme-settings schemas.
 */
export function validateDawnTheme(files: Record<string, string>): {
  ok: boolean;
  issues: string[];
} {
  const issues: string[] = [];
  const parsed: Record<string, unknown> = {};
  for (const [name, text] of Object.entries(files)) {
    if (!name.endsWith(".json")) continue;
    try {
      parsed[name] = JSON.parse(text);
    } catch (e) {
      issues.push(`${name}: invalid JSON (${(e as Error).message})`);
    }
  }
  for (const name of [
    "templates/index.json",
    "templates/product.json",
    "sections/header-group.json",
    "sections/footer-group.json",
  ]) {
    if (parsed[name]) issues.push(...checkTemplate(parsed[name] as TemplateJson, name));
  }
  const data = parsed["config/settings_data.json"] as
    { current?: Record<string, Json> } | undefined;
  if (data) {
    const current = data.current;
    if (!current || typeof current !== "object")
      issues.push('config/settings_data.json: needs a "current" object');
    else {
      const defs = dawn.globalSettings as SettingDef[];
      for (const [k, v] of Object.entries(current)) {
        if (k === "color_schemes") {
          const schemes = v as Record<string, { settings: Record<string, string> }>;
          for (const s of SCHEMES) {
            const set = schemes?.[s]?.settings;
            if (!set) {
              issues.push(`config/settings_data.json: missing ${s}`);
              continue;
            }
            for (const f of dawn.colorSchemeFields) {
              if (!(f in set)) issues.push(`config/settings_data.json: ${s} is missing ${f}`);
              else if (f !== "background_gradient" && !HEX.test(set[f]!))
                issues.push(`config/settings_data.json: ${s}.${f} "${set[f]}" isn't a hex colour`);
            }
          }
          continue;
        }
        const def = defs.find((d) => d.id === k);
        if (!def) {
          issues.push(
            `config/settings_data.json: "${k}" isn't a Dawn ${DAWN_VERSION} theme setting`,
          );
          continue;
        }
        if (def.type === "font_picker") {
          if (typeof v !== "string" || !/^[a-z0-9_]+_[nio][1-9]$/.test(v))
            issues.push(
              `config/settings_data.json: ${k} "${String(v)}" isn't a Shopify font handle`,
            );
          continue;
        }
        issues.push(...checkSetting(def, k, v, "config/settings_data.json"));
      }
    }
  }
  return { ok: issues.length === 0, issues };
}
