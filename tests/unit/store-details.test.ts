import { describe, expect, it } from "vitest";
import { POST as createProjectRoute } from "@/app/api/projects/route";
import { POST as saveDetails } from "@/app/api/projects/[id]/store-details/route";
import {
  applyPolicyTerms,
  applyStoreDetails,
  openPolicyQuestions,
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
import { runPreflight } from "@/lib/export/preflight";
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
        details: { ...details, returnShipping: "store", shippingCost: "free", duties: "included" },
        acknowledgeRest: true,
      }),
      { params: Promise.resolve({ id: p.id }) },
    );
    expect(res.status).toBe(200);
    const project = await getProject(p.id);
    expect(project.inputs.store.supportEmail).toBe("help@fieldcoffee.example");
    expect(project.inputs.context.shippingOrigin).toBe("Austin, USA");
    expect(JSON.stringify(project.content)).toContain("Field Coffee LLC");
    const body = (handle: string) => project.content!.pages.find((x) => x.handle === handle)!;
    expect(body("refund-policy").bodyHtml).toContain("<strong>Return shipping:</strong> We pay");
    expect(body("shipping-policy").bodyHtml).toContain("Shipping is free on every order.");
    expect(body("shipping-policy").bodyHtml).toContain("<strong>Duties and taxes:</strong>");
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

describe("return terms only the merchant can decide", () => {
  const refund = [
    "<h2>Returns</h2>",
    "<p>Return unused items within 30 days.</p>",
    "<p>[CONFIRM: who pays for return shipping]</p>",
    "<ul><li>[CONFIRM: how long refunds take]</li><li>[CONFIRM: whether exchanges are offered]</li></ul>",
    "<p>[CONFIRM: restocking fee, if any]</p>",
  ].join("");

  async function contentWith(bodies: Record<string, string>) {
    const p = await dripperProject("Return terms");
    await runContent(ctxFor(p.id));
    const content = (await getProject(p.id)).content!;
    return {
      ...content,
      pages: content.pages.map((pg) =>
        bodies[pg.handle] != null ? { ...pg, bodyHtml: bodies[pg.handle]! } : pg,
      ),
    };
  }

  it("asks, and writes nothing until the merchant answers", async () => {
    const content = await contentWith({ "refund-policy": refund });
    const none = StoreDetails.parse({ supportEmail: "a@b.example" });
    expect(openPolicyQuestions(content, none, ctx)).toEqual([
      "Return shipping",
      "Refund timing",
      "Exchanges",
    ]);
    expect(applyPolicyTerms(content, none, ctx)).toBe(content);
  });

  it("puts each answer where its note was, and leaves notes the form can't answer", async () => {
    const content = await contentWith({ "refund-policy": refund });
    const answers = StoreDetails.parse({
      returnShipping: "customer",
      refundTime: "5–10 business days",
      exchanges: "no",
    });
    const out = applyStoreDetails(content, answers, ctx);
    const body = out.pages.find((p) => p.handle === "refund-policy")!.bodyHtml;
    expect(body).toContain(
      "<p><strong>Return shipping:</strong> For a change-of-mind return, you pay the postage",
    );
    expect(body).toContain("within 5–10 business days of us receiving your return.");
    expect(body).toContain("<li><strong>Exchanges:</strong> We don't offer exchanges.");
    expect(body).toContain("[CONFIRM: restocking fee, if any]");
    expect(body.match(/\[CONFIRM:/g)).toHaveLength(1);
    expect(openPolicyQuestions(out, answers, ctx)).toEqual([]);

    // Changing an answer later rewrites the sentence instead of adding a second one.
    const changed = applyStoreDetails(out, { ...answers, returnShipping: "store" }, ctx);
    const again = changed.pages.find((p) => p.handle === "refund-policy")!.bodyHtml;
    expect(again).toContain("<strong>Return shipping:</strong> We pay for return shipping,");
    expect(again.match(/Return shipping:/g)).toHaveLength(1);
  });

  it("states the answers in the refund policy even when it never asked", async () => {
    const content = await contentWith({ "refund-policy": "<p>Return unused items.</p>" });
    const out = applyStoreDetails(content, StoreDetails.parse({ exchanges: "yes" }), ctx);
    const body = out.pages.find((p) => p.handle === "refund-policy")!.bodyHtml;
    expect(body).toMatch(/<p><strong>Exchanges:<\/strong> We offer exchanges\./);
    expect(body).not.toContain("Return shipping:");
  });

  it("a completed form clears every policy blocker the form can clear", async () => {
    // The notes the first real build produced, in the shapes the writer used.
    const content = await contentWith({
      "refund-policy": [
        "<h2>Returns</h2><p>Return unused items within [RETURN WINDOW] days.</p>",
        "<p>[CONFIRM: who pays for return shipping and the cost if the customer pays]</p>",
        "<p>Refunds: [CONFIRM: how long refunds take once the return arrives].</p>",
        "<table><tbody><tr><td>Exchanges</td><td>[CONFIRM: whether exchanges are offered]</td></tr></tbody></table>",
        "<h2>Damaged items</h2><p>If your order arrives damaged we cover the return cost.</p>",
      ].join(""),
      "shipping-policy": [
        "<p>Orders ship within [PROCESSING TIME].</p>",
        "<ul><li>[CONFIRM: flat or calculated rate]</li>",
        "<li>[CONFIRM: whether duties or taxes are charged on delivery]</li></ul>",
      ].join(""),
    });
    const before = runPreflight({
      listing: null,
      content,
      brand: null,
      analysis: null,
      assets: [],
    });
    expect(before.items.find((i) => i.id === "policies")!.status).toBe("fail");

    // Answering one of two terms a shared note asks about must not clear it.
    const half = applyStoreDetails(
      await contentWith({
        "shipping-policy": "<p>[CONFIRM: flat or calculated rate, and who pays duties]</p>",
      }),
      StoreDetails.parse({ shippingCost: "calculated" }),
      ctx,
    );
    expect(half.pages.find((p) => p.handle === "shipping-policy")!.bodyHtml).toContain(
      "[CONFIRM: flat or calculated rate, and who pays duties]",
    );

    const full = StoreDetails.parse({
      ...details,
      returnShipping: "customer",
      refundTime: "5–10 business days",
      exchanges: "no",
      shippingCost: "flat",
      flatShippingRate: "4.99",
      duties: "customer",
    });
    const out = applyStoreDetails(content, full, ctx);
    const refundBody = out.pages.find((p) => p.handle === "refund-policy")!.bodyHtml;
    const shipBody = out.pages.find((p) => p.handle === "shipping-policy")!.bodyHtml;
    for (const body of [refundBody, shipBody]) expect(body).not.toContain("[CONFIRM:");
    // The customer-pays answer agrees with the damaged-items section and names the cost.
    expect(refundBody).toContain("at the rate your carrier charges");
    expect(refundBody).toContain("faulty, damaged or wrong, we cover the return cost");
    expect(refundBody).toContain("<strong>Exchanges:</strong> We don't offer exchanges.");
    expect(shipBody).toContain("Shipping is a flat rate of $4.99 per order.");
    expect(shipBody).toContain("<strong>Duties and taxes:</strong> International orders");
    expect(openPolicyQuestions(out, full, ctx)).toEqual([]);
    const after = runPreflight({
      listing: null,
      content: out,
      brand: null,
      analysis: null,
      assets: [],
    });
    expect(after.items.find((i) => i.id === "policies")!.status).toBe("pass");
  });
});
