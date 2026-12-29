import type { StoreContent, StoreDetails } from "@/lib/schemas";
import { formatMoney } from "@/lib/utils";
import { fillPlaceholder, findPlaceholders } from "./structure";

/**
 * One short form instead of dozens of [PLACEHOLDERS]: each detail the merchant saves is written
 * into every page, policy and homepage section that asks for it.
 */

export interface DetailField {
  key: keyof StoreDetails;
  label: string;
  help?: string;
  placeholder?: string;
  inputMode?: "email" | "numeric" | "decimal" | "tel";
  wide?: boolean;
  /** A choice instead of free text. The empty choice means "not decided yet". */
  options?: { value: string; label: string }[];
}

export const STORE_DETAIL_FIELDS: DetailField[] = [
  {
    key: "supportEmail",
    label: "Support email",
    placeholder: "help@yourstore.com",
    inputMode: "email",
  },
  { key: "businessName", label: "Legal business name", help: "Shown in your policies." },
  {
    key: "businessAddress",
    label: "Business address",
    placeholder: "Street, city, postcode, country",
    wide: true,
  },
  { key: "shippingOrigin", label: "Ships from", placeholder: "e.g. Los Angeles, USA" },
  { key: "processingTime", label: "Order processing time", placeholder: "e.g. 1–2 business days" },
  { key: "deliveryTime", label: "Delivery time", placeholder: "e.g. 5–8 business days" },
  {
    key: "returnWindowDays",
    label: "Return window (days)",
    placeholder: "e.g. 30",
    inputMode: "numeric",
  },
  {
    key: "returnShipping",
    label: "Who pays for return shipping?",
    options: [
      { value: "", label: "Not decided yet" },
      { value: "customer", label: "The customer pays" },
      { value: "store", label: "We pay" },
      { value: "store_if_faulty", label: "We pay only if the item is faulty or wrong" },
    ],
  },
  {
    key: "refundTime",
    label: "Refunds are paid within",
    help: "After you receive the return.",
    placeholder: "e.g. 5–10 business days",
  },
  {
    key: "exchanges",
    label: "Do you offer exchanges?",
    options: [
      { value: "", label: "Not decided yet" },
      { value: "yes", label: "Yes" },
      { value: "no", label: "No" },
    ],
  },
  {
    key: "freeShippingOver",
    label: "Free shipping on orders over",
    help: "Leave empty if you don't offer it.",
    placeholder: "e.g. 50",
    inputMode: "decimal",
  },
  {
    key: "jurisdiction",
    label: "Governing law",
    help: "The state or country whose law applies to your terms.",
    placeholder: "e.g. California, United States",
  },
  { key: "phone", label: "Phone", help: "Optional.", inputMode: "tel" },
];

/** Starting values for the form: what's saved, else what the project already knows. */
export function suggestedDetails(
  saved: StoreDetails,
  known: { storeName: string; shippingOrigin: string; market: string },
): StoreDetails {
  return {
    ...saved,
    businessName: saved.businessName || known.storeName,
    shippingOrigin: saved.shippingOrigin || known.shippingOrigin,
    jurisdiction: saved.jurisdiction || known.market,
  };
}

export function hasStoreDetails(d: StoreDetails) {
  return Object.values(d).some((v) => v.trim() !== "");
}

/**
 * Return terms only the merchant can decide. Each answer becomes one plain sentence in the refund
 * policy; without an answer the policy says nothing on the point and the checklist blocks it.
 */
interface ReturnTerm {
  key: "returnShipping" | "refundTime" | "exchanges";
  label: string;
  /** Matches the words inside a "[CONFIRM: …]" note about this term. */
  about: RegExp;
  sentence: (d: StoreDetails) => string;
}

const RETURN_TERMS: ReturnTerm[] = [
  {
    key: "returnShipping",
    label: "Return shipping",
    about:
      /return (shipping|postage|label|cost)|who pays|cost of (a )?return|pays? (for )?(the )?return/i,
    sentence: (d) =>
      d.returnShipping === "customer"
        ? "You pay the cost of sending a return back to us."
        : d.returnShipping === "store"
          ? "We pay for return shipping."
          : d.returnShipping === "store_if_faulty"
            ? "We pay for return shipping when an item arrives faulty, damaged or wrong. For any other return, you pay the cost of sending it back."
            : "",
  },
  {
    key: "refundTime",
    label: "Refund timing",
    about:
      /refund[^\]]*(time|timing|days|when|how long|how soon|process|issued|paid)|(when|how long|how soon)[^\]]*refund/i,
    sentence: (d) =>
      d.refundTime.trim()
        ? `Approved refunds are sent to your original payment method within ${d.refundTime.trim()} of us receiving your return.`
        : "",
  },
  {
    key: "exchanges",
    label: "Exchanges",
    about: /exchange/i,
    sentence: (d) =>
      d.exchanges === "yes"
        ? "We offer exchanges. Contact us and we'll arrange one."
        : d.exchanges === "no"
          ? "We don't offer exchanges. To get a different item, return yours for a refund and place a new order."
          : "",
  },
];

/** The return terms the merchant has answered, as shopper-ready sentences. */
export function returnTermSentences(d: StoreDetails) {
  return RETURN_TERMS.map((t) => ({ key: t.key, label: t.label, sentence: t.sentence(d) })).filter(
    (t) => t.sentence,
  );
}

const CONFIRM_NOTE = /\[CONFIRM:\s*([^\]]*)\]/g;
const termsIn = (text: string) =>
  RETURN_TERMS.filter((t) => [...text.matchAll(CONFIRM_NOTE)].some((m) => t.about.test(m[1]!)));

/** Return questions a page still asks that the store details form can answer. */
export function openReturnQuestions(content: StoreContent, d: StoreDetails) {
  const asked = new Set(content.pages.flatMap((p) => termsIn(p.bodyHtml)).map((t) => t.key));
  return RETURN_TERMS.filter((t) => asked.has(t.key) && !t.sentence(d)).map((t) => t.label);
}

const isRefundPolicy = (p: { handle: string; kind: string }) =>
  p.kind === "policy" && /refund|return/.test(p.handle);
const stated = (t: ReturnTerm, sentence: string) => `<strong>${t.label}:</strong> ${sentence}`;

/**
 * Write the merchant's return terms into the pages: a paragraph or list item that held a
 * "[CONFIRM: …]" note about a term becomes the sentence for their answer, a sentence written by an
 * earlier save is brought up to date, and the refund policy always ends up stating every answer.
 */
export function applyReturnTerms(content: StoreContent, d: StoreDetails): StoreContent {
  const answered = RETURN_TERMS.filter((t) => t.sentence(d));
  if (!answered.length) return content;
  let changed = false;
  const pages = content.pages.map((page) => {
    let html = page.bodyHtml;
    const done = new Set<string>();
    // Sentences from an earlier save.
    for (const t of answered) {
      const old = new RegExp(`<strong>${t.label}:</strong>[^<]*`, "g");
      if (old.test(html)) {
        html = html.replace(old, stated(t, t.sentence(d)));
        done.add(t.key);
      }
    }
    for (const tag of ["li", "p", "dd"]) {
      const block = new RegExp(
        `<${tag}\\b[^>]*>((?:(?!</${tag}>)[\\s\\S])*?\\[CONFIRM:[^\\]]*\\](?:(?!</${tag}>)[\\s\\S])*?)</${tag}>\\s*`,
        "gi",
      );
      html = html.replace(block, (whole: string, inner: string) => {
        const notes = [...inner.matchAll(CONFIRM_NOTE)];
        const terms = termsIn(inner).filter((t) => t.sentence(d));
        // Leave the block alone when it also holds a note the form can't answer.
        if (!terms.length || notes.some((m) => !answered.some((t) => t.about.test(m[1]!))))
          return whole;
        const fresh = terms.filter((t) => !done.has(t.key));
        for (const t of fresh) done.add(t.key);
        return fresh.length
          ? `<${tag}>${fresh.map((t) => stated(t, t.sentence(d))).join(" ")}</${tag}>`
          : "";
      });
    }
    if (isRefundPolicy(page))
      for (const t of answered) if (!done.has(t.key)) html += `<p>${stated(t, t.sentence(d))}</p>`;
    if (html === page.bodyHtml) return page;
    changed = true;
    return { ...page, bodyHtml: html };
  });
  return changed ? { ...content, pages } : content;
}

type Rule = [RegExp, (d: StoreDetails, ctx: FillContext) => string];

export interface FillContext {
  currency: string;
  /** e.g. "29 December 2026"; used for policy "last updated" dates. */
  today?: string;
}

const days = (v: string) => v.replace(/[^\d]/g, "");

/** Which saved detail answers a placeholder, matched on the words inside the brackets. */
const RULES: Rule[] = [
  [/^(SUPPORT|CONTACT|CUSTOMER SERVICE) EMAIL|^EMAIL( ADDRESS)?$/, (d) => d.supportEmail],
  [/^(LEGAL )?(BUSINESS|COMPANY|STORE) NAME$/, (d) => d.businessName],
  [/^(BUSINESS|COMPANY|MAILING|RETURN|RETURNS) ADDRESS$|^ADDRESS$/, (d) => d.businessAddress],
  [/^(SHIPPING ORIGIN|SHIPS FROM|WAREHOUSE LOCATION)$/, (d) => d.shippingOrigin],
  [/^(ORDER )?(PROCESSING|HANDLING) TIME$/, (d) => d.processingTime],
  [/^(DELIVERY|SHIPPING|TRANSIT) TIME$/, (d) => d.deliveryTime],
  [/^RETURN (WINDOW|PERIOD)( IN DAYS)?$/, (d) => days(d.returnWindowDays)],
  [/^REFUND( PROCESSING)? (TIME|PERIOD)$/, (d) => d.refundTime],
  [
    /^(AMOUNT|FREE SHIPPING (THRESHOLD|MINIMUM|AMOUNT))$/,
    (d, c) => {
      const n = Number(d.freeShippingOver.replace(/[^\d.]/g, ""));
      return d.freeShippingOver.trim() && Number.isFinite(n) && n > 0
        ? formatMoney(n, c.currency)
        : "";
    },
  ],
  [/^(JURISDICTION|GOVERNING LAW|STATE\/COUNTRY|STATE OR COUNTRY)$/, (d) => d.jurisdiction],
  [/^PHONE( NUMBER)?( \(OPTIONAL\))?$/, (d) => d.phone],
  [/^CURRENCY$/, (_d, c) => c.currency],
  [/^(EFFECTIVE |LAST UPDATED )?DATE$/, (_d, c) => c.today ?? ""],
];

/** The value for one "[TOKEN]", or "" when no saved detail answers it. */
export function detailFor(token: string, details: StoreDetails, ctx: FillContext): string {
  const inner = token
    .replace(/^\[|\]$/g, "")
    .trim()
    .toUpperCase();
  for (const [re, value] of RULES) if (re.test(inner)) return value(details, ctx).trim();
  return "";
}

/** "Ships in 1–2 business days business days" → one unit (templates differ on who adds it). */
const DOUBLED_UNIT = /\b((?:business |working )?(?:days?|hours?|weeks?))(\s+|-)\1\b/gi;

function tidy<T>(v: T): T {
  if (typeof v === "string") return v.replace(DOUBLED_UNIT, "$1") as T;
  if (Array.isArray(v)) return v.map(tidy) as T;
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tidy(x)])) as T;
  return v;
}

/** Write every saved detail into the content. Placeholders without an answer stay as they are. */
export function applyStoreDetails(
  content: StoreContent,
  details: StoreDetails,
  ctx: FillContext,
): StoreContent {
  if (!hasStoreDetails(details)) return content;
  let next = applyReturnTerms(content, details);
  const tokens = new Set(findPlaceholders(content).map((h) => h.token));
  let filled = 0;
  for (const token of tokens) {
    if (token.startsWith("[CONFIRM")) continue;
    const value = detailFor(token, details, ctx);
    if (!value) continue;
    next = fillPlaceholder(next, token, value);
    filled += 1;
  }
  return filled || next !== content ? tidy(next) : content;
}

/** Placeholders still waiting for an answer (not counting facts to confirm). */
export function openPlaceholders(content: StoreContent) {
  return [
    ...new Set(
      findPlaceholders(content)
        .map((h) => h.token)
        .filter((t) => !t.startsWith("[CONFIRM")),
    ),
  ];
}
