import * as React from "react";
import Link from "next/link";

/** Routes that belong to the authenticated application host. */
const APP_ROUTE = /^\/(?:auth|dashboard|onboarding|safety)(?:[/?#]|$)/;

/**
 * Relative link that is safe in every environment. Application routes use a plain document navigation, because in
 * production the proxy answers them on the public host with a redirect to the application host, which a client-side
 * (fetch-based) navigation cannot follow. The destination host is therefore always chosen by the server.
 */
export function AppLink({ href, ...props }: Omit<React.ComponentProps<"a">, "href"> & { href: string }) {
  return APP_ROUTE.test(href) ? <a href={href} {...props} /> : <Link href={href} {...props} />;
}
