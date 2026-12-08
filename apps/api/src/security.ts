import { isIP } from "node:net";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

/**
 * Headers on every API response. The console's dev server sends the same set,
 * with a CSP that can load the page. Keep the names in step with
 * `apps/console/security-headers.ts` and `docs/operator-setup.md`.
 */
export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "strict-transport-security": "max-age=15552000",
  "content-security-policy":
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  // 204 and 304 must not carry a body.
  if (response.status === 204 || response.status === 304) {
    return new Response(null, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * True when the browser used https. A direct caller cannot force this with
 * `X-Forwarded-Proto`: that header counts only when the socket peer is a
 * trusted proxy, and only its last value (the hop that proxy added).
 */
export function requestIsHttps(c: Context): boolean {
  if (new URL(c.req.url).protocol === "https:") return true;
  if (!peerIsTrusted(c)) return false;
  const forwarded = c.req.header("x-forwarded-proto");
  if (!forwarded) return false;
  return forwarded.split(",").at(-1)?.trim().toLowerCase() === "https";
}

/** Loopback is always trusted. `TRUSTED_PROXIES` adds the proxies in front of the API. */
export function trustedProxyPeers(
  env: Record<string, string | undefined> = process.env,
): Set<string> {
  const configured = (env.TRUSTED_PROXIES ?? "")
    .split(",")
    .map((item) => normalizeIp(item))
    .filter((item): item is string => item !== undefined);
  return new Set(["127.0.0.1", "::1", ...configured]);
}

function normalizeIp(value: string): string | undefined {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.startsWith("::ffff:")) {
    const mapped = trimmed.slice("::ffff:".length);
    if (isIP(mapped) === 4) return mapped;
  }
  return isIP(trimmed) === 0 ? undefined : trimmed;
}

function socketAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    // app.request() in tests has no socket unless the test supplies one.
    return undefined;
  }
}

function peerIsTrusted(c: Context): boolean {
  const address = socketAddress(c);
  const normalized = address ? normalizeIp(address) : undefined;
  return normalized !== undefined && trustedProxyPeers().has(normalized);
}

/**
 * Address used for registration and verification limits. A direct caller is
 * the socket peer. `X-Forwarded-For` is read only from a trusted proxy, and
 * only its last valid IP, so a client cannot pick a fresh key per request.
 * Login lockout does not use this value: it is counted per email.
 */
export function requestClientKey(c: Context): string {
  const socket = socketAddress(c);
  const socketKey = socket ? normalizeIp(socket) : undefined;
  if (peerIsTrusted(c)) {
    const forwarded = (c.req.header("x-forwarded-for") ?? "")
      .split(",")
      .map((item) => normalizeIp(item))
      .filter((item): item is string => item !== undefined);
    const client = forwarded.at(-1);
    if (client) return `ip:${client}`;
  }
  if (socketKey) return `ip:${socketKey}`;
  return "ip:unknown";
}
