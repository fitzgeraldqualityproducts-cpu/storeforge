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
      { value: "customer", label: "The customer pays, unless the item is faulty or wrong" },
      { value: "store", label: "We always pay" },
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
    key: "shippingCost",
    label: "How do you charge for shipping?",
    options: [
      { value: "", label: "Not decided yet" },
      { value: "calculated", label: "Calculated at checkout" },
      { value: "flat", label: "A flat rate per order" },
      { value: "free", label: "Free on every order" },
    ],
  },
  {
    key: "flatShippingRate",
    label: "Flat rate amount",
    help: "Only if you chose a flat rate.",
    placeholder: "e.g. 4.99",
    inputMode: "decimal",
  },
  {
    key: "duties",
    label: "Duties and import taxes on international orders",
    options: [
      { value: "", label: "Not decided yet" },
      { value: "customer", label: "The customer pays them on delivery" },
      { value: "included", label: "Included in our prices" },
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
 * Policy terms only the merchant can decide. Each answer becomes one plain sentence in its policy;
 * without an answer the policy says nothing on the point and the checklist blocks it.
 */
interface PolicyTerm {
  key: "returnShipping" | "refundTime" | "exchanges" | "shippingCost" | "duties";
  label: string;
  /** Which policy states this term even when it never asked: matched on the page handle. */
  home: RegExp;
  /** True when the words inside a "[CONFIRM: …]" note ask about this term. */
  about: (note: string) => boolean;
  sentence: (d: StoreDetails, ctx: FillContext) => string;
}

const REFUND_PAGE = /refund|return/;
const SHIPPING_PAGE = /shipping|delivery/;
const amount = (v: string, currency: string) => {
  const n = Number(v.replace(/[^\d.]/g, ""));
  return v.trim() && Number.isFinite(n) && n > 0 ? formatMoney(n, currency) : "";
};

const POLICY_TERMS: PolicyTerm[] = [
  {
    key: "returnShipping",
    label: "Return shipping",
    home: REFUND_PAGE,
    about: (n) =>
      /return (shipping|postage|label|cost)|who pays|cost of (a )?return|pays? (for )?(the )?return/i.test(
        n,
      ),
    // The faulty-item exception is stated either way, so this never contradicts a damaged-items
    // section, and the cost is named so a "what does it cost" note is answered too.
    sentence: (d) =>
      d.returnShipping === "customer" || d.returnShipping === "store_if_faulty"
        ? "For a change-of-mind return, you pay the postage to send it back to us, at the rate your carrier charges. If your item arrived faulty, damaged or wrong, we cover the return cost."
        : d.returnShipping === "store"
          ? "We pay for return shipping, so sending an item back costs you nothing."
          : "",
  },
  {
    key: "refundTime",
    label: "Refund timing",
    home: REFUND_PAGE,
    about: (n) =>
      /refund[^\]]*(time|timing|days|when|how long|how soon|process|issued|paid)|(when|how long|how soon)[^\]]*refund/i.test(
        n,
      ),
    sentence: (d) =>
      d.refundTime.trim()
        ? `Approved refunds are sent to your original payment method within ${d.refundTime.trim()} of us receiving your return.`
        : "",
  },
  {
    key: "exchanges",
    label: "Exchanges",
    home: REFUND_PAGE,
    about: (n) => /exchange/i.test(n),
    sentence: (d) =>
      d.exchanges === "yes"
        ? "We offer exchanges. Contact us and we'll arrange one."
        : d.exchanges === "no"
          ? "We don't offer exchanges. To get a different item, return yours for a refund and place a new order."
          : "",
  },
  {
    key: "shippingCost",
    label: "Shipping cost",
    home: SHIPPING_PAGE,
    about: (n) =>
      !/return/i.test(n) &&
      /flat|calculated|(shipping|delivery|postage) (rates?|costs?|fees?|charges?|prices?)|(cost|price|rate) of (shipping|delivery)|how (shipping|delivery) is (charged|priced)|how much (is |does )?(shipping|delivery)/i.test(
        n,
      ),
    sentence: (d, c) => {
      if (d.shippingCost === "free") return "Shipping is free on every order.";
      if (d.shippingCost === "calculated")
        return "Shipping is calculated at checkout from your address and what you order, and you see the cost before you pay.";
      if (d.shippingCost !== "flat") return "";
      const rate = amount(d.flatShippingRate, c.currency);
      return rate
        ? `Shipping is a flat rate of ${rate} per order.`
        : "Shipping is a flat rate per order, shown at checkout before you pay.";
    },
  },
  {
    key: "duties",
    label: "Duties and taxes",
    home: SHIPPING_PAGE,
    about: (n) => /dut(y|ies)|customs|import (tax|fee|charge)|tax(es)?\b|vat\b/i.test(n),
    sentence: (d) =>
      d.duties === "customer"
        ? "International orders may be charged duties or import taxes by your country's customs when they arrive. Those charges are yours to pay and aren't included in our prices."
        : d.duties === "included"
          ? "Duties and import taxes are included in our prices, so there is nothing more to pay on delivery."
          : "",
  },
];

/** The policy terms the merchant has answered, as shopper-ready sentences. */
export function policyTermSentences(d: StoreDetails, ctx: FillContext) {
  return POLICY_TERMS.map((t) => ({
    key: t.key,
    label: t.label,
    sentence: t.sentence(d, ctx),
  })).filter((t) => t.sentence);
}

const CONFIRM_NOTE = /\[CONFIRM:\s*([^\]]*)\]/g;
const termsFor = (note: string) => POLICY_TERMS.filter((t) => t.about(note));
const notesIn = (text: string) => [...text.matchAll(CONFIRM_NOTE)].map((m) => m[1]!);

/** Policy questions a page still asks that the store details form can answer. */
export function openPolicyQuestions(content: StoreContent, d: StoreDetails, ctx: FillContext) {
  const asked = new Set(
    content.pages.flatMap((p) => notesIn(p.bodyHtml).flatMap(termsFor)).map((t) => t.key),
  );
  return POLICY_TERMS.filter((t) => asked.has(t.key) && !t.sentence(d, ctx)).map((t) => t.label);
}

const stated = (t: PolicyTerm, sentence: string) => `<strong>${t.label}:</strong> ${sentence}`;

/**
 * Write the merchant's policy terms into the pages. A "[CONFIRM: …]" note is answered only when
 * every term it asks about has an answer; its paragraph or list item then becomes the sentence
 * for those answers. A sentence written by an earlier save is brought up to date, and each term's
 * own policy always ends up stating it.
 */
export function applyPolicyTerms(
  content: StoreContent,
  d: StoreDetails,
  ctx: FillContext,
): StoreContent {
  const answered = POLICY_TERMS.filter((t) => t.sentence(d, ctx));
  if (!answered.length) return content;
  const say = (t: PolicyTerm) => stated(t, t.sentence(d, ctx));
  /** The answered terms a note asks about, or null when the form can't fully answer it. */
  const answers = (note: string) => {
    const terms = termsFor(note);
    return terms.length && terms.every((t) => answered.includes(t)) ? terms : null;
  };
  let changed = false;
  const pages = content.pages.map((page) => {
    let html = page.bodyHtml;
    const done = new Set<string>();
    // Sentences from an earlier save.
    for (const t of answered) {
      const old = new RegExp(`<strong>${t.label}:</strong>[^<]*`, "g");
      if (old.test(html)) {
        html = html.replace(old, say(t));
        done.add(t.key);
      }
    }
    for (const tag of ["li", "p", "dd"]) {
      const block = new RegExp(
        `<${tag}\\b[^>]*>((?:(?!</${tag}>)[\\s\\S])*?\\[CONFIRM:[^\\]]*\\](?:(?!</${tag}>)[\\s\\S])*?)</${tag}>\\s*`,
        "gi",
      );
      html = html.replace(block, (whole: string, inner: string) => {
        const each = notesIn(inner).map(answers);
        // Leave the block alone when it holds a note the form can't fully answer.
        if (each.some((terms) => !terms)) return whole;
        const fresh = [...new Set(each.flatMap((terms) => terms ?? []))].filter(
          (t) => !done.has(t.key),
        );
        for (const t of fresh) done.add(t.key);
        return fresh.length ? `<${tag}>${fresh.map(say).join(" ")}</${tag}>` : "";
      });
    }
    // Notes outside a paragraph or list item (a table cell, a heading): take the note out and
    // state the answer at the end of the page instead.
    const loose: PolicyTerm[] = [];
    html = html.replace(CONFIRM_NOTE, (whole: string, note: string) => {
      const terms = answers(note);
      if (!terms) return whole;
      loose.push(...terms);
      return "";
    });
    for (const t of answered) {
      const belongs = page.kind === "policy" && t.home.test(page.handle);
      if (!done.has(t.key) && (belongs || loose.includes(t))) {
        html += `<p>${say(t)}</p>`;
        done.add(t.key);
      }
    }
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
  let next = applyPolicyTerms(content, details, ctx);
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
