// Production origins are deliberately fixed: request headers never choose a redirect host.
export const PUBLIC_ORIGIN = "https://www.porisrom.com";
export const APP_ORIGIN = "https://app.porisrom.com";

export function appPath(path: string) {
  return process.env.NODE_ENV === "production" ? `${APP_ORIGIN}${path}` : path;
}

export function isAppRoute(path: string) {
  return ["/auth", "/api/auth", "/dashboard", "/onboarding", "/safety"].some(
    prefix => path === prefix || path.startsWith(`${prefix}/`),
  );
}
