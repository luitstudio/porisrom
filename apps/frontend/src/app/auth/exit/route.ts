import { NextRequest, NextResponse } from "next/server";

import { PUBLIC_ORIGIN } from "@/lib/site-domains";

/**
 * Leaves the authentication area for this environment's public homepage. Used after signing out and by the close
 * button of the authentication dialog. "/" is not enough: on the production application host it leads back to the
 * dashboard and therefore to the login page.
 */
export function GET(request: NextRequest) {
  const destination = process.env.NODE_ENV === "production" ? PUBLIC_ORIGIN : new URL("/", request.nextUrl);
  const response = NextResponse.redirect(destination, 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
