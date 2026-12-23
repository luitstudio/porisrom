import { safeReturnPath } from "@/lib/return-path";

/**
 * Holds the backend's single-use challenge between Google's callback and the password step. HTTP-only and limited to
 * the auth pages, so it never appears in a URL or in browser scripts.
 */
export const GOOGLE_CONNECT_COOKIE = "porisrom_google_connect";

export function googleConnectCookieOptions(maxAge = 10 * 60) {
  return { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/auth", maxAge } as const;
}

/** The challenge a rejected Google exchange came with, if this account can be connected with its password. */
export function linkChallengeFrom(errorData: unknown): string | null {
  const challenge = errorData && typeof errorData === "object" ? (errorData as { linkChallenge?: unknown }).linkChallenge : null;
  return typeof challenge === "string" && challenge ? challenge : null;
}

/** For display only: the backend verifies the challenge itself. Null when there is none or it has expired. */
export function challengeEmail(challenge: string | undefined, now = Date.now()): string | null {
  try {
    const payload = JSON.parse(Buffer.from(challenge?.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: unknown; exp?: unknown };
    return typeof payload.email === "string" && typeof payload.exp === "number" && payload.exp * 1000 > now ? payload.email : null;
  } catch {
    return null;
  }
}

/** Where the visitor was heading, from the login URL Auth.js stored when Google sign-in started. */
export function returnPathFromCallbackCookie(cookieHeader: string | null | undefined): string | null {
  const value = cookieHeader?.split(";").map((part) => part.trim())
    .find((part) => /^(?:__Secure-)?authjs\.callback-url=/.test(part));
  if (!value) return null;
  try {
    const url = new URL(decodeURIComponent(value.slice(value.indexOf("=") + 1)), "http://return.invalid");
    return safeReturnPath(url.searchParams.get("from"));
  } catch {
    return null;
  }
}

export function googleConnectPath(from: string | null) {
  return `/auth/login?step=connect-google${from ? `&from=${encodeURIComponent(from)}` : ""}`;
}
