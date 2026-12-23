/**
 * The backend service on the private Compose network: reachable only by containers of the same project, never by a
 * browser. The one plain-HTTP origin allowed in production, and only for server-side calls (BACKEND_URL).
 */
const INTERNAL_BACKEND_ORIGIN = "http://backend:4000";

export function backendOrigin(value: string, name: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`${name} must be a valid backend origin`); }
  const local = ["localhost", "::1", "[::1]"].includes(url.hostname) || /^127\./.test(url.hostname) || url.hostname.endsWith(".localhost");
  const internal = name === "BACKEND_URL" && url.origin === INTERNAL_BACKEND_ORIGIN;
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      !["https:", "http:"].includes(url.protocol) ||
      (process.env.NODE_ENV === "production" && !internal && (url.protocol !== "https:" || local))) {
    throw new Error(`${name} must be a credential-free HTTPS origin outside localhost in production`);
  }
  return url.origin;
}
