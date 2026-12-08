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
 * True when the browser used https. Behind a reverse proxy the API request itself
 * is often http; the proxy states the browser scheme in `X-Forwarded-Proto`.
 * Operators must set that header from the connection they accepted, not copy a
 * value the client supplied.
 */
export function requestIsHttps(c: Context): boolean {
  if (new URL(c.req.url).protocol === "https:") return true;
  const forwarded = c.req.header("x-forwarded-proto");
  if (!forwarded) return false;
  return forwarded.split(",")[0]?.trim().toLowerCase() === "https";
}

const CLIENT_ADDRESS = /^(?:[0-9a-fA-F:.]+)$/;

/**
 * Address used for registration and verification limits. Prefers the first
 * `X-Forwarded-For` hop when it looks like an IP; otherwise the socket address.
 * A proxy must overwrite `X-Forwarded-For` with the client it saw. Login
 * lockout does not use this value: it is counted per email.
 */
export function requestClientKey(c: Context): string {
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim() ?? "";
    if (first.length <= 64 && CLIENT_ADDRESS.test(first)) {
      return `ip:${first.toLowerCase()}`;
    }
  }
  try {
    const address = getConnInfo(c).remote.address;
    if (address && address.length <= 64 && CLIENT_ADDRESS.test(address)) {
      return `ip:${address.toLowerCase()}`;
    }
  } catch {
    // app.request() in tests has no socket.
  }
  return "ip:unknown";
}
