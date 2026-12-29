import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { env } from "@/lib/config";
import { normalizeShopDomain } from "./client";
import { exchangeClientCredentials, type ExchangedToken } from "./oauth";

/**
 * Session-only Shopify credentials. A token typed into the app is never written to disk: it is
 * sealed (AES-256-GCM) into an httpOnly, SameSite=Strict cookie and, while a push job runs,
 * held in this process's memory. The key comes from SESSION_SECRET, or is random per process
 * (so a restart forgets every token).
 */

export const SHOPIFY_COOKIE = "sf_shopify";
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export interface ShopifyCredentials {
  domain: string;
  token: string;
  source: "session" | "env";
}

const g = globalThis as unknown as {
  __storeforgeSessionKey?: Buffer;
  __storeforgeVault?: Map<string, { creds: ShopifyCredentials; expires: number }>;
  __storeforgeEnvToken?: { key: string; token: ExchangedToken };
};

function key(): Buffer {
  const secret = env().SESSION_SECRET;
  if (secret) return createHash("sha256").update(secret).digest();
  g.__storeforgeSessionKey ??= randomBytes(32);
  return g.__storeforgeSessionKey;
}

/** `tokenExpiresAt`: when the token itself stops working (24 h for Dev Dashboard apps). */
export function sealCredentials(
  domain: string,
  token: string,
  now = Date.now(),
  tokenExpiresAt?: number,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const expires = Math.min(now + SESSION_TTL_MS, tokenExpiresAt ?? Infinity);
  const plain = Buffer.from(JSON.stringify({ d: domain, t: token, e: expires }));
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64url");
}

export function openCredentials(sealed: string, now = Date.now()): ShopifyCredentials | null {
  try {
    const buf = Buffer.from(sealed, "base64url");
    if (buf.length < 29) return null;
    const decipher = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    const plain = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
    const v = JSON.parse(plain.toString("utf8")) as { d?: string; t?: string; e?: number };
    if (!v.d || !v.t || !v.e || v.e < now) return null;
    return { domain: normalizeShopDomain(v.d), token: v.t, source: "session" };
  } catch {
    return null;
  }
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/** True when the server's own settings name a store and a way to authenticate to it. */
export function envConfigured() {
  const e = env();
  return Boolean(
    e.SHOPIFY_STORE_DOMAIN &&
    (e.SHOPIFY_ADMIN_ACCESS_TOKEN || (e.SHOPIFY_CLIENT_ID && e.SHOPIFY_CLIENT_SECRET)),
  );
}

const REFRESH_MARGIN_MS = 10 * 60 * 1000;

/**
 * Credentials from server env vars: a store plus either a Dev Dashboard app's Client ID and
 * secret (exchanged for a 24-hour token, cached in memory and renewed before it expires) or a
 * ready-made Admin API token.
 */
export async function envCredentials(
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<ShopifyCredentials | null> {
  const e = env();
  if (!e.SHOPIFY_STORE_DOMAIN) return null;
  let domain: string;
  try {
    domain = normalizeShopDomain(e.SHOPIFY_STORE_DOMAIN);
  } catch {
    return null;
  }
  if (e.SHOPIFY_CLIENT_ID && e.SHOPIFY_CLIENT_SECRET) {
    const cacheKey = `${domain}|${e.SHOPIFY_CLIENT_ID}`;
    const cached = g.__storeforgeEnvToken;
    if (cached?.key === cacheKey && cached.token.expiresAt - REFRESH_MARGIN_MS > Date.now())
      return { domain, token: cached.token.token, source: "env" };
    const token = await exchangeClientCredentials({
      domain,
      clientId: e.SHOPIFY_CLIENT_ID,
      clientSecret: e.SHOPIFY_CLIENT_SECRET,
      fetchImpl: opts.fetchImpl,
    });
    g.__storeforgeEnvToken = { key: cacheKey, token };
    return { domain, token: token.token, source: "env" };
  }
  if (!e.SHOPIFY_ADMIN_ACCESS_TOKEN) return null;
  return { domain, token: e.SHOPIFY_ADMIN_ACCESS_TOKEN, source: "env" };
}

/** The session cookie wins over env vars, so a merchant can push to a store of their choice. */
export async function resolveCredentials(req: Request): Promise<ShopifyCredentials | null> {
  const sealed = readCookie(req, SHOPIFY_COOKIE);
  const fromCookie = sealed ? openCredentials(sealed) : null;
  return fromCookie ?? envCredentials();
}

export function cookieOptions(req: Request, maxAgeSec = SESSION_TTL_MS / 1000) {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: new URL(req.url).protocol === "https:",
    path: "/",
    maxAge: maxAgeSec,
  };
}

// ---- in-memory hand-off to the push job (job payloads are stored in the database) ----

function vault() {
  g.__storeforgeVault ??= new Map();
  return g.__storeforgeVault;
}

export function stashForJob(projectId: string, creds: ShopifyCredentials) {
  vault().set(projectId, { creds, expires: Date.now() + 30 * 60 * 1000 });
}

export async function credentialsForJob(
  projectId: string,
  domain: string,
): Promise<ShopifyCredentials | null> {
  const v = vault().get(projectId);
  if (v && v.expires > Date.now() && v.creds.domain === domain) return v.creds;
  const fromEnv = await envCredentials();
  return fromEnv && fromEnv.domain === domain ? fromEnv : null;
}

export function clearForJob(projectId: string) {
  vault().delete(projectId);
}
