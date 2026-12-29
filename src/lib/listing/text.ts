/** Shared text helpers for listing fields (isomorphic). */

/** Length limits enforced on listing fields (SEO guidance; Shopify's own limits are higher). */
export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MAX = 155;
export const HANDLE_MAX = 60;
export const ALT_MAX = 125;

/** Truncate at a word boundary so the result is at most `max` characters. */
export function truncateAtWord(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  const out = (at > max * 0.5 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,;:–—-]+$/, "");
  return out.length <= max ? out : out.slice(0, max);
}

/** Shopify-style handle: lowercase a–z0–9 with single hyphens, at most `max` characters. */
export function toHandle(text: string, max = 60): string {
  const base = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!base) return "product";
  if (base.length <= max) return base;
  const cut = base.slice(0, max + 1);
  const at = cut.lastIndexOf("-");
  return (at > max * 0.5 ? cut.slice(0, at) : base.slice(0, max)).replace(/-+$/, "");
}

/** Text content of simple HTML (tags removed, entities for the common cases decoded). */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|h2|h3|tr|th|td)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .trim();
}

export const CONFIRM_RE = /\[CONFIRM:\s*([^\]]+)\]/g;

/** Every unresolved [CONFIRM: …] marker, in order, de-duplicated. */
export function confirmMarkers(...texts: string[]): string[] {
  const out = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(CONFIRM_RE)) out.add(m[1]!.trim());
  return [...out];
}

/**
 * Wrap [CONFIRM: …] markers and [BRACKETED PLACEHOLDERS] in <mark> for previews. Only for HTML
 * that was already sanitized; placeholders contain no markup.
 */
export function highlightPlaceholders(html: string): string {
  return html.replace(
    /\[CONFIRM:[^\]<]*\]|\[[A-Z0-9][A-Z0-9 &'’()/.,+-]{0,60}\]/g,
    (m) => `<mark class="confirm-mark">${m}</mark>`,
  );
}

const CONFIRM_ANY = /\[CONFIRM:[^\]]*\]/;

/**
 * A description as a shopper should see it. A [CONFIRM: …] note marks a fact the merchant
 * hasn't verified, so the line, row or paragraph that carries one is left out (never replaced
 * with a guess). Lists, tables and headings left empty by that go too. The notes stay in the
 * merchant's own copy and checklist.
 */
export function withoutConfirm(html: string): string {
  if (!CONFIRM_ANY.test(html)) return html;
  let out = html;
  for (const tag of ["li", "tr", "dd", "dt", "p", "h2", "h3", "h4", "h5", "h6"]) {
    const block = new RegExp(
      `<${tag}\\b[^>]*>(?:(?!</${tag}>)[\\s\\S])*?\\[CONFIRM:[^\\]]*\\](?:(?!</${tag}>)[\\s\\S])*?</${tag}>\\s*`,
      "gi",
    );
    out = out.replace(block, "");
  }
  out = out.replace(/\s*\[CONFIRM:[^\]]*\]/g, "");
  for (let i = 0; i < 4; i++)
    out = out.replace(/<(ul|ol|dl|table|tbody|thead)\b[^>]*>\s*<\/\1>\s*/gi, "");
  // A heading with nothing left under it.
  for (let i = 0; i < 4; i++)
    out = out.replace(/<h([2-6])\b[^>]*>(?:(?!<\/h\1>)[\s\S])*<\/h\1>\s*(?=<h[2-6]\b|$)/gi, "");
  return out.trim();
}

/** Plain text with any [CONFIRM: …] note removed. */
export function textWithoutConfirm(text: string): string {
  return text
    .replace(/\s*\[CONFIRM:[^\]]*\]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
