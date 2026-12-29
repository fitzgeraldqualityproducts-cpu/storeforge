import { z } from "zod";
import { json, parseBody, rateLimit, route } from "@/lib/api";
import { createProject, listProjects, updateProject } from "@/lib/db/projects";
import { enqueueJob } from "@/lib/jobs/runner";
import { ProjectInputs } from "@/lib/schemas";
import { POLICIES } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((u) => {
    try {
      return ["http:", "https:"].includes(new URL(u).protocol);
    } catch {
      return false;
    }
  }, "Enter a full link, e.g. https://example.com/product");

const CreateBody = z.object({
  name: z.string().max(120).optional(),
  /** Quick start: a product link. With the rights confirmation, the store is built at once. */
  url: httpUrl.optional(),
  rightsAccepted: z.boolean().default(false),
});

/** "Store from example.com" until the brand kit names the store. */
function nameFor(url: string | undefined) {
  if (!url) return "Untitled store";
  return `Store from ${new URL(url).hostname.replace(/^www\./, "")}`.slice(0, 120);
}

export const GET = route(async () => {
  const projects = await listProjects();
  return json({
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      steps: p.steps,
      brandName: p.brandKit?.selectedName ?? null,
      title: p.listing?.title ?? null,
    })),
  });
});

export const POST = route(async (req) => {
  const body = await parseBody(req, CreateBody);
  let project = await createProject(body.name?.trim() || nameFor(body.url));
  if (!body.url) return json({ project, job: null }, 201);
  project = await updateProject(project.id, {
    inputs: ProjectInputs.parse({ urls: [body.url] }),
    rightsAck: body.rightsAccepted
      ? { accepted: true, at: new Date().toISOString() }
      : { accepted: false, at: null },
    steps: { input: { status: "ready", updatedAt: new Date().toISOString(), error: null } },
  });
  if (!body.rightsAccepted) return json({ project, job: null }, 201);
  rateLimit(req, "ai", POLICIES.ai);
  const job = await enqueueJob(project.id, "pipeline", {});
  return json({ project, job }, 201);
});
