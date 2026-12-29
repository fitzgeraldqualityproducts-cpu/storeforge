import { NextResponse } from "next/server";
import { z } from "zod";
import { json, parseBody, rateLimit, route } from "@/lib/api";
import { env } from "@/lib/config";
import { POLICIES } from "@/lib/security/rate-limit";
import { createAdminClient, normalizeShopDomain } from "@/lib/shopify/client";
import { exchangeClientCredentials } from "@/lib/shopify/oauth";
import { REQUIRED_SCOPES, hasScope } from "@/lib/shopify/scopes";
import {
  SHOPIFY_COOKIE,
  cookieOptions,
  resolveCredentials,
  sealCredentials,
} from "@/lib/shopify/session";

export const dynamic = "force-dynamic";

const Body = z.union([
  z.object({
    storeDomain: z.string().min(1).max(200),
    clientId: z.string().trim().min(8).max(200),
    clientSecret: z.string().trim().min(8).max(200),
  }),
  z.object({
    storeDomain: z.string().min(1).max(200),
    accessToken: z.string().trim().min(10).max(200),
  }),
]);

/** Which store this browser session pushes to (never returns the token). */
export const GET = route(async (req) => {
  let creds: Awaited<ReturnType<typeof resolveCredentials>> = null;
  let problem: string | null = null;
  try {
    creds = await resolveCredentials(req);
  } catch (err) {
    // Server-configured Client ID/secret that Shopify refused: say why instead of failing.
    problem = err instanceof Error ? err.message : "Couldn't connect with the server's settings.";
  }
  return json({
    problem,
    connected: Boolean(creds),
    domain: creds?.domain ?? null,
    source: creds?.source ?? null,
  });
});

/**
 * Connect a store for this browser session. Takes a Dev Dashboard app's Client ID and secret
 * (exchanged for a 24-hour token; the secret itself is never stored) or a ready-made Admin API
 * token from an older custom app. The token is checked, then kept in an encrypted cookie.
 */
export const POST = route(async (req) => {
  rateLimit(req, "shopify-session", POLICIES.export);
  const body = await parseBody(req, Body);
  const domain = normalizeShopDomain(body.storeDomain);
  const exchanged =
    "clientId" in body
      ? await exchangeClientCredentials({
          domain,
          clientId: body.clientId,
          clientSecret: body.clientSecret,
        })
      : null;
  const token = exchanged?.token ?? ("accessToken" in body ? body.accessToken : "");
  const missingScopes = exchanged
    ? REQUIRED_SCOPES.filter((s) => !hasScope(exchanged.scopes, s))
    : [];
  const client = createAdminClient({
    domain,
    token,
    apiVersion: env().SHOPIFY_API_VERSION,
    maxRetries: 2,
  });
  const data = await client.request<{ shop: { name: string; myshopifyDomain: string } }>(
    `query StoreForgeVerify { shop { name myshopifyDomain } }`,
  );
  const res = NextResponse.json({
    connected: true,
    domain,
    source: "session",
    shopName: data.shop.name,
    missingScopes,
  });
  res.cookies.set(
    SHOPIFY_COOKIE,
    sealCredentials(domain, token, Date.now(), exchanged?.expiresAt),
    cookieOptions(req),
  );
  return res;
});

/** Forget the session token. */
export const DELETE = route(async (req) => {
  const res = NextResponse.json({ connected: false });
  res.cookies.set(SHOPIFY_COOKIE, "", { ...cookieOptions(req), maxAge: 0 });
  return res;
});
