import type { RequestHandler } from "express";

// Conservative, response-header-only baseline for an API that serves JSON, public profile images and
// explicitly typed PDFs. Intentionally omitted until the HTTPS topology is confirmed and tested:
// Strict-Transport-Security (belongs at the TLS-terminating proxy), Content-Security-Policy
// (would affect the PDF viewer and cross-origin image use) and Cross-Origin-Resource-Policy
// (public uploads are loaded cross-origin by the marketplace and admin apps).
export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

/** Sets each header only when a handler or an upstream proxy has not already set it, so values never duplicate. */
export function securityHeaders(): RequestHandler {
  return (_request, response, next) => {
    for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
      if (!response.hasHeader(name)) response.setHeader(name, value);
    }
    next();
  };
}
