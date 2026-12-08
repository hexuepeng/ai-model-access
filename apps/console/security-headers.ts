/** Response headers for the console. Keep in step with the API and operator-setup. */
export const BASE_SECURITY_HEADERS = {
  "strict-transport-security": "max-age=15552000",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
} as const;

/** CSP for the built page. Inline style attributes need unsafe-inline. */
export const CONSOLE_CSP_PRODUCTION =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'";

/** CSP for `vite` dev, which needs the module client and its websocket. */
export const CONSOLE_CSP_DEV =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; worker-src 'self' blob:; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'";

export function consoleSecurityHeaders(csp: string): Record<string, string> {
  return {
    ...BASE_SECURITY_HEADERS,
    "content-security-policy": csp,
  };
}

/** Adds the headers HTML can carry. Frame and HSTS headers still come from the host. */
export function productionIndexHtml(html: string): string {
  if (html.includes('http-equiv="Content-Security-Policy"')) return html;
  const meta = [
    `    <meta http-equiv="Content-Security-Policy" content="${CONSOLE_CSP_PRODUCTION}" />`,
    `    <meta name="referrer" content="strict-origin-when-cross-origin" />`,
  ].join("\n");
  return html.replace("</head>", `${meta}\n  </head>`);
}
