import "server-only";

// Server only: PORISROM_SITE_ENV does not exist in the browser, so a client component importing this module would
// silently resolve to production. Client code must use relative links (see AppLink); the proxy picks the host.
//
// Origins are deliberately fixed in code: request headers never choose a redirect host. The ONLY switch is the
// deployment-time variable PORISROM_SITE_ENV, set by the operator in the container environment, never by a request:
//   unset or "production"  -> the production hostnames (default; behaviour unchanged)
//   "staging"              -> the single staging marketplace host, so staging never redirects to production
// Any other value is a configuration error and stops the process at start-up instead of guessing.
const SITES = {
  production: {
    publicOrigin: "https://www.porisrom.com",
    appOrigin: "https://app.porisrom.com",
    apexHost: "porisrom.com" as string | null,
    hosts: ["porisrom.com", "www.porisrom.com", "app.porisrom.com"] as readonly string[],
  },
  staging: {
    publicOrigin: "https://staging.porisrom.com",
    appOrigin: "https://staging.porisrom.com",
    apexHost: null as string | null,
    hosts: ["staging.porisrom.com"] as readonly string[],
  },
} as const;

export function resolveSite(value: string | undefined) {
  const name = value?.trim() || "production";
  if (name !== "production" && name !== "staging") throw new Error(`PORISROM_SITE_ENV must be 'production' or 'staging', got '${name}'`);
  return { name, ...SITES[name] };
}

const site = resolveSite(process.env.PORISROM_SITE_ENV);
export const SITE_ENV = site.name;
export const PUBLIC_ORIGIN = site.publicOrigin;
export const APP_ORIGIN = site.appOrigin;
export const PUBLIC_HOST = new URL(PUBLIC_ORIGIN).hostname;
export const APP_HOST = new URL(APP_ORIGIN).hostname;
export const APEX_HOST = site.apexHost;
export const ALLOWED_HOSTS = site.hosts;
/** True when marketplace and application share a host (staging); no www/app separation applies. */
export const SINGLE_HOST = PUBLIC_HOST === APP_HOST;

export function isAppRoute(path: string) {
  return ["/auth", "/api/auth", "/dashboard", "/onboarding", "/safety"].some(
    prefix => path === prefix || path.startsWith(`${prefix}/`),
  );
}
