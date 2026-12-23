import { BackendApiError } from "@/lib/backend-api";
import type { GoogleExchangeDiagnostic } from "@/lib/google-auth-diagnostics";

/** Codes that may appear in /auth/login?error=…; anything else is reported as a generic failure, never echoed. */
export const AUTH_ERROR_MESSAGES = {
  google_link_required: "This email already has a Porisrom password. Log in with it below.",
  google_connect_expired: "That took a little too long. Continue with Google again to connect your account.",
  google_invalid: "Google couldn’t verify that sign-in. Please try again.",
  google_unavailable: "We couldn’t complete Google sign-in right now. Please try again in a moment.",
  account_inactive: "This account isn’t active. Contact support@porisrom.com for help.",
  rate_limited: "Too many attempts. Wait a few minutes, then try again.",
  // Auth.js built-in codes
  AccessDenied: "Google sign-in was cancelled or not permitted. Please try again.",
  OAuthCallbackError: "Google sign-in was cancelled or interrupted. Please try again.",
  Configuration: "Sign-in is temporarily unavailable. Please try again in a moment.",
} as const;

export function authErrorMessage(code: unknown): string | null {
  if (typeof code !== "string" || !code) return null;
  return Object.hasOwn(AUTH_ERROR_MESSAGES, code)
    ? AUTH_ERROR_MESSAGES[code as keyof typeof AUTH_ERROR_MESSAGES]
    : "We couldn’t sign you in. Please try again.";
}

export type LoginRejection = "invalid" | "inactive" | "rate_limited" | "unavailable" | "expired" | "in_use";

/**
 * Why the backend refused a password. Only its own answer means an inactive account: any other 403 comes from something
 * in between, such as a proxy allowlist, and must not be reported as a problem with the visitor's account.
 */
export function loginRejection(error: unknown): LoginRejection {
  if (!(error instanceof BackendApiError)) return "unavailable";
  if (error.status === 403) return error.message === "Account is not active" ? "inactive" : "unavailable";
  if (error.status === 429) return "rate_limited";
  return error.status >= 500 ? "unavailable" : "invalid";
}

export function googleFailurePath(category: GoogleExchangeDiagnostic["category"]): string {
  const code: Record<GoogleExchangeDiagnostic["category"], keyof typeof AUTH_ERROR_MESSAGES> = {
    password_account_link_required: "google_link_required",
    invalid_or_unverified_google_identity: "google_invalid",
    inactive_account: "account_inactive",
    rate_limited: "rate_limited",
    backend_server_failure: "google_unavailable",
    backend_rejected: "google_unavailable",
    exchange_unavailable: "google_unavailable",
  };
  return `/auth/login?error=${code[category]}`;
}
