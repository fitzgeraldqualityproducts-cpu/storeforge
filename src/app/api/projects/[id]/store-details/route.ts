import { z } from "zod";
import { json, parseBody, route } from "@/lib/api";
import { getProject, updateProject, type ProjectUpdate } from "@/lib/db/projects";
import { finalizeContent, withStoreDetails } from "@/lib/pipeline/content";
import { StoreDetails } from "@/lib/schemas";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({
  details: StoreDetails,
  /** "I'll fill whatever is left in Shopify before launch." */
  acknowledgeRest: z.boolean().default(false),
});

/**
 * Save the store's business details and write them into every page, policy and homepage
 * section that has a matching placeholder. Doesn't regenerate anything.
 */
export const POST = route<Ctx>(async (req, { params }) => {
  const { id } = await params;
  const body = await parseBody(req, Body);
  const current = await getProject(id);
  const details = Object.fromEntries(
    Object.entries(body.details).map(([k, v]) => [k, v.trim()]),
  ) as StoreDetails;
  const inputs = {
    ...current.inputs,
    store: details,
    context: {
      ...current.inputs.context,
      shippingOrigin: details.shippingOrigin || current.inputs.context.shippingOrigin,
    },
  };
  const update: ProjectUpdate = { inputs };
  if (current.content) {
    const next = { ...current, inputs };
    const filled = withStoreDetails(next, current.content);
    update.content = finalizeContent(next, {
      ...filled,
      placeholdersAcknowledged: body.acknowledgeRest || current.content.placeholdersAcknowledged,
    });
    if (JSON.stringify(update.content) !== JSON.stringify(current.content)) {
      update.changed = ["content"];
      update.steps = {
        content: { status: "ready", updatedAt: new Date().toISOString(), error: null },
      };
    }
  }
  const project = await updateProject(id, update);
  return json({ project });
});
