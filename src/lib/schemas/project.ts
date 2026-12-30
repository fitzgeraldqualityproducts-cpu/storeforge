import { z } from "zod";
import { Tone, WIZARD_STEPS, WizardStep } from "./common";

export const ProjectContext = z.object({
  niche: z.string().max(200).default(""),
  targetCustomer: z.string().max(500).default(""),
  tone: Tone.default("Minimal"),
  brandName: z.string().max(60).default(""),
  /** Target retail price in the project currency (optional). */
  targetPrice: z.number().positive().nullable().default(null),
  /** Target gross margin as a percentage, e.g. 60 for 60% (optional). */
  targetMarginPct: z.number().min(0).max(95).nullable().default(null),
  /** Unit cost (product + shipping) if known. */
  unitCost: z.number().nonnegative().nullable().default(null),
  shippingOrigin: z.string().max(100).default(""),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default("USD"),
  targetMarket: z.string().max(100).default("United States"),
  /** BCP-47-ish language code for customer-facing copy; derived from target market when empty. */
  language: z.string().max(20).default("en"),
  competitorUrls: z.array(z.string().url()).max(5).default([]),
  notes: z.string().max(4000).default(""),
});
export type ProjectContext = z.infer<typeof ProjectContext>;

/**
 * Business details that fill the [PLACEHOLDERS] in pages and policies. Empty until the merchant
 * saves them; nothing here is ever guessed on their behalf.
 */
export const StoreDetails = z.object({
  supportEmail: z.string().max(200).default(""),
  businessName: z.string().max(120).default(""),
  businessAddress: z.string().max(300).default(""),
  shippingOrigin: z.string().max(100).default(""),
  /** A full phrase, e.g. "1–2 business days". */
  processingTime: z.string().max(60).default(""),
  /** A full phrase, e.g. "5–8 business days". */
  deliveryTime: z.string().max(60).default(""),
  /** Number of days, e.g. "30". */
  returnWindowDays: z.string().max(10).default(""),
  /** Order value for free shipping, e.g. "50"; empty when there's no such offer. */
  freeShippingOver: z.string().max(20).default(""),
  /** Governing law for the terms, e.g. "California, United States". */
  jurisdiction: z.string().max(120).default(""),
  phone: z.string().max(40).default(""),
  /** Who pays to send a return back: "customer", "store", "store_if_faulty", or "" (not answered). */
  returnShipping: z.enum(["", "customer", "store", "store_if_faulty"]).default(""),
  /** A full phrase, e.g. "5–10 business days". */
  refundTime: z.string().max(60).default(""),
  /** How shipping is charged: "calculated", "flat", "free", or "" (not answered). */
  shippingCost: z.enum(["", "calculated", "flat", "free"]).default(""),
  /** The flat rate, e.g. "4.99"; only used when shippingCost is "flat". */
  flatShippingRate: z.string().max(20).default(""),
  /** Duties and import taxes: "customer" pays on delivery, "included" in prices, or "". */
  duties: z.enum(["", "customer", "included"]).default(""),
  /** "yes", "no", or "" (not answered). */
  exchanges: z.enum(["", "yes", "no"]).default(""),
});
export type StoreDetails = z.infer<typeof StoreDetails>;

export const ProjectInputs = z.object({
  urls: z.array(z.string().url()).max(3).default([]),
  context: ProjectContext.default(ProjectContext.parse({})),
  store: StoreDetails.default(StoreDetails.parse({})),
});
export type ProjectInputs = z.infer<typeof ProjectInputs>;

export const RightsAck = z.object({
  accepted: z.boolean(),
  at: z.string().datetime().nullable(),
});
export type RightsAck = z.infer<typeof RightsAck>;

export const StepStatus = z.enum(["empty", "running", "ready", "stale", "error"]);
export type StepStatus = z.infer<typeof StepStatus>;

export const StepState = z.object({
  status: StepStatus.default("empty"),
  updatedAt: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
});
export type StepState = z.infer<typeof StepState>;

const stepShape = Object.fromEntries(
  WIZARD_STEPS.map((s) => [s, StepState.default(StepState.parse({}))]),
) as Record<WizardStep, z.ZodDefault<typeof StepState>>;
export const StepsState = z.object(stepShape);
export type StepsState = z.infer<typeof StepsState>;

export const ProjectStatus = z.enum(["draft", "generating", "ready", "exported"]);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

/** Fields shared by the API representation of a project (JSON columns already parsed). */
export const ProjectSummary = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: ProjectStatus,
  inputs: ProjectInputs,
  rightsAck: RightsAck,
  steps: StepsState,
});
export type ProjectSummary = z.infer<typeof ProjectSummary>;
