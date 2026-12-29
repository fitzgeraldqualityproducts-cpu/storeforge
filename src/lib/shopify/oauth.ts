import { backoffDelay, sleep as realSleep } from "@/lib/retry";
import { normalizeShopDomain, ShopifyError } from "./client";

/**
 * Client credentials grant: how an app created in Shopify's Dev Dashboard gets an Admin API
 * token for a store in the same organization. (Shopify no longer lets merchants create the old
 * admin "custom apps" that showed a permanent shpat_ token.) Tokens last 24 hours.
 * https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant
 */
export interface ExchangedToken {
  token: string;
  /** Scopes the store granted to the app installation. */
  scopes: string[];
  expiresAt: number;
}

const PROBLEMS: Record<string, (domain: string) => string> = {
  shop_not_permitted: (d) =>
    `Shopify won't issue a token for ${d} because the app and the store aren't in the same Shopify organization. Create the app from this store's own admin (Settings → Apps → Develop apps → Build apps in Dev Dashboard) and install it on this store.`,
  application_cannot_be_found: () =>
    "Shopify doesn't recognise that Client ID. Copy it again from your app's Settings page in the Dev Dashboard.",
  invalid_client: () =>
    "Shopify rejected the Client ID or Client secret. Copy both again from your app's Settings page in the Dev Dashboard.",
  app_not_installed: (d) =>
    `The app isn't installed on ${d} yet. Open the app in the Dev Dashboard, choose Install app and pick this store.`,
};

export async function exchangeClientCredentials(opts: {
  domain: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}): Promise<ExchangedToken> {
  const domain = normalizeShopDomain(opts.domain);
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? realSleep;
  const now = opts.now ?? Date.now;
  let last = "Couldn't reach Shopify";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(backoffDelay(attempt, 500, 4000));
    let res: Response;
    try {
      res = await doFetch(`https://${domain}/admin/oauth/access_token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: opts.clientId,
          client_secret: opts.clientSecret,
        }),
        signal: AbortSignal.timeout(20_000),
        redirect: "error",
      });
    } catch {
      last = `Couldn't reach ${domain}`;
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      last = `Shopify returned ${res.status}`;
      continue;
    }
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Shopify answers unknown stores and some errors with an HTML page.
    }
    if (res.ok && typeof body.access_token === "string" && body.access_token) {
      const ttl = typeof body.expires_in === "number" ? body.expires_in : 86_399;
      return {
        token: body.access_token,
        scopes: typeof body.scope === "string" ? body.scope.split(",").filter(Boolean) : [],
        expiresAt: now() + ttl * 1000,
      };
    }
    if (res.status === 404)
      throw new ShopifyError(`Couldn't find ${domain}. Check the store address.`, "NOT_FOUND");
    const code = typeof body.error === "string" ? body.error : "";
    const known = PROBLEMS[code]?.(domain);
    const detail = typeof body.error_description === "string" ? body.error_description : "";
    throw new ShopifyError(
      known ??
        `Shopify didn't issue a token for ${domain}${detail || code ? ` (${detail || code})` : ` (HTTP ${res.status})`}. Check the Client ID and secret, and that the app is installed on this store.`,
      "UNAUTHORIZED",
    );
  }
  throw new ShopifyError(
    `${last}. Check the store address and try again in a moment.`,
    "UNAVAILABLE",
  );
}
