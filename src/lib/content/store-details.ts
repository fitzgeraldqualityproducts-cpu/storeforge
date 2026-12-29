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
  let next = content;
  const tokens = new Set(findPlaceholders(content).map((h) => h.token));
  let filled = 0;
  for (const token of tokens) {
    if (token.startsWith("[CONFIRM")) continue;
    const value = detailFor(token, details, ctx);
    if (!value) continue;
    next = fillPlaceholder(next, token, value);
    filled += 1;
  }
  return filled ? tidy(next) : content;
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
