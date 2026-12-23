/** Areas a visitor may be returned to after authenticating. Auth and API routes are excluded to prevent loops. */
const RETURN_AREAS = ["/dashboard", "/safety", "/freelancers", "/companies"];

/** Returns a same-site path, or null for anything that is not plainly one (absolute, protocol-relative, encoded tricks). */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 512 || !value.startsWith("/") || value.startsWith("//")) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null;
  let url: URL;
  try { url = new URL(value, "https://return.invalid"); } catch { return null; }
  if (url.origin !== "https://return.invalid" || url.pathname.startsWith("//")) return null;
  if (!RETURN_AREAS.some(area => url.pathname === area || url.pathname.startsWith(`${area}/`))) return null;
  return `${url.pathname}${url.search}`;
}

/** Login URL that preserves where the visitor was heading. */
export function loginPath(from: unknown): string {
  const path = safeReturnPath(from);
  return path ? `/auth/login?from=${encodeURIComponent(path)}` : "/auth/login";
}
