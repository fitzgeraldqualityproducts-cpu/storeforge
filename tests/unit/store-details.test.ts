import { describe, expect, it } from "vitest";
import { POST as createProjectRoute } from "@/app/api/projects/route";
import { POST as saveDetails } from "@/app/api/projects/[id]/store-details/route";
import {
  applyStoreDetails,
  detailFor,
  openPlaceholders,
  suggestedDetails,
} from "@/lib/content/store-details";
import { prisma } from "@/lib/db/client";
import { projectPreflight } from "@/lib/db/preflight";
import { listAssets } from "@/lib/db/assets";
import { getProject } from "@/lib/db/projects";
import type { JobContext } from "@/lib/jobs/runner";
import { runContent } from "@/lib/pipeline/content";
import { StoreDetails } from "@/lib/schemas";
import { dripperProject } from "../support/dripper";

const ctxFor = (projectId: string): JobContext => ({
  jobId: "t",
  projectId,
  type: "content",
  payload: {},
  progress: async () => undefined,
});

const details = StoreDetails.parse({
  supportEmail: "help@fieldcoffee.example",
  businessName: "Field Coffee LLC",
  businessAddress: "1 Main St, Austin, TX 78701, USA",
  shippingOrigin: "Austin, USA",
  processingTime: "1–2 business days",
  deliveryTime: "5–8 business days",
  returnWindowDays: "30 days",
  freeShippingOver: "50",
  jurisdiction: "Texas, United States",
});
const ctx = { currency: "USD", today: "29 December 2026" };

const post = (url: string, body: unknown) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("store details", () => {
  it("matches placeholders to saved answers and leaves the rest alone", () => {
    expect(detailFor("[SUPPORT EMAIL]", details, ctx)).toBe("help@fieldcoffee.example");
    expect(detailFor("[BUSINESS NAME]", details, ctx)).toBe("Field Coffee LLC");
    expect(detailFor("[RETURN WINDOW]", details, ctx)).toBe("30");
    expect(detailFor("[FREE SHIPPING THRESHOLD]", details, ctx)).toBe("$50.00");
    expect(detailFor("[AMOUNT]", details, ctx)).toBe("$50.00");
    expect(detailFor("[DATE]", details, ctx)).toBe("29 December 2026");
    expect(detailFor("[PHONE (OPTIONAL)]", details, ctx)).toBe("");
    expect(detailFor("[FOUNDER NAME]", details, ctx)).toBe("");
    expect(detailFor("[AMOUNT]", StoreDetails.parse({ supportEmail: "a@b.c" }), ctx)).toBe("");
    expect(
      suggestedDetails(StoreDetails.parse({}), {
        storeName: "Field Coffee",
        shippingOrigin: "",
        market: "United States",
      }),
    ).toMatchObject({ businessName: "Field Coffee", jurisdiction: "United States" });
  });

  it("fills every matching blank across the store and tidies doubled units", async () => {
    const p = await dripperProject("Details");
    await runContent(ctxFor(p.id));
    const before = (await getProject(p.id)).content!;
    const openBefore = openPlaceholders(before);
    expect(openBefore).toContain("[SUPPORT EMAIL]");

    const withUnit = {
      ...before,
      announcementBar: "Ships in [PROCESSING TIME] business days",
    };
    const filled = applyStoreDetails(withUnit, details, ctx);
    expect(filled.announcementBar).toBe("Ships in 1–2 business days");
    const text = JSON.stringify(filled);
    expect(text).toContain("help@fieldcoffee.example");
    expect(text).toContain("30-day returns");
    expect(text).not.toMatch(/\[(SUPPORT EMAIL|BUSINESS NAME|RETURN WINDOW|DELIVERY TIME)\]/);
    expect(openPlaceholders(filled).length).toBeLessThan(openBefore.length);
    // Nothing is filled until the merchant saves something.
    expect(applyStoreDetails(before, StoreDetails.parse({}), ctx)).toBe(before);
  });

  it("saves through the route, clears the checklist item and survives a rewrite", async () => {
    const p = await dripperProject("Details route");
    await runContent(ctxFor(p.id));
    const failing = await projectPreflight(await getProject(p.id), await listAssets(p.id));
    expect(failing.items.find((i) => i.id === "placeholders")!.status).toBe("fail");

    const res = await saveDetails(
      post(`http://localhost/api/projects/${p.id}/store-details`, {
        details,
        acknowledgeRest: true,
      }),
      { params: Promise.resolve({ id: p.id }) },
    );
    expect(res.status).toBe(200);
    const project = await getProject(p.id);
    expect(project.inputs.store.supportEmail).toBe("help@fieldcoffee.example");
    expect(project.inputs.context.shippingOrigin).toBe("Austin, USA");
    expect(JSON.stringify(project.content)).toContain("Field Coffee LLC");
    expect(project.steps.content.status).toBe("ready");
    const passing = await projectPreflight(project, await listAssets(p.id));
    expect(passing.items.find((i) => i.id === "placeholders")!.status).toBe("pass");

    // Editing Step 1 doesn't wipe the details, and regenerating the content re-applies them.
    const { PATCH } = await import("@/app/api/projects/[id]/route");
    await PATCH(
      new Request(`http://localhost/api/projects/${p.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ inputs: { urls: [], context: { niche: "Coffee" } } }),
      }),
      { params: Promise.resolve({ id: p.id }) },
    );
    expect((await getProject(p.id)).inputs.store.businessName).toBe("Field Coffee LLC");
    await runContent(ctxFor(p.id));
    const again = (await getProject(p.id)).content!;
    expect(JSON.stringify(again)).toContain("help@fieldcoffee.example");
    expect(openPlaceholders(again)).not.toContain("[SUPPORT EMAIL]");
  });
});

describe("quick start", () => {
  it("creates the project from a link and starts building at once", async () => {
    const res = await createProjectRoute(
      post("http://localhost/api/projects", {
        url: "https://www.shop.example/products/dripper",
        rightsAccepted: true,
      }),
      undefined as never,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { project: { id: string }; job: { type: string } | null };
    expect(body.job?.type).toBe("pipeline");
    const project = await getProject(body.project.id);
    expect(project.name).toBe("Store from shop.example");
    expect(project.inputs.urls).toEqual(["https://www.shop.example/products/dripper"]);
    expect(project.rightsAck.accepted).toBe(true);
    // Leave nothing running for other tests.
    await prisma.job.deleteMany({ where: { projectId: project.id } });
  });

  it("doesn't build without the rights confirmation, and rejects non-links", async () => {
    const res = await createProjectRoute(
      post("http://localhost/api/projects", { url: "https://shop.example/p" }),
      undefined as never,
    );
    const body = (await res.json()) as { project: { id: string }; job: unknown };
    expect(body.job).toBeNull();
    expect(await prisma.job.count({ where: { projectId: body.project.id } })).toBe(0);
    const bad = await createProjectRoute(
      post("http://localhost/api/projects", { url: "javascript:alert(1)", rightsAccepted: true }),
      undefined as never,
    );
    expect(bad.status).toBe(400);
  });
});
