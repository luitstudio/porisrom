"use server";

import { AuthError } from "next-auth";
import { cookies } from "next/headers";
import { z } from "zod";

import { signIn } from "@/auth";
import { BackendApiError, backendFetch } from "@/lib/backend-api";
import { GOOGLE_CONNECT_COOKIE, googleConnectCookieOptions } from "@/lib/google-connect";
import { safeReturnPath } from "@/lib/return-path";

/**
 * On success the caller loads `redirectTo` as a full document, so no client state from before sign-in survives.
 */
export type AuthActionResult = { redirectTo: string } | { error: string };

const email = z.string().trim().toLowerCase().email("Enter a valid email address.");
const loginSchema = z.object({ email, password: z.string().min(1, "Enter your password.") });
const signupSchema = z.object({
  email,
  password: z.string().min(8, "Use at least 8 characters.").max(72, "Use 72 characters or fewer."),
});

const LOGIN_ERRORS: Record<string, string> = {
  inactive: "This account isn’t active. Contact support@porisrom.com for help.",
  rate_limited: "Too many attempts. Wait a few minutes, then try again.",
  unavailable: "We couldn’t reach Porisrom right now. Please try again in a moment.",
};

export async function loginAction(input: { email: string; password: string; from?: string | null }): Promise<AuthActionResult> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your details and try again." };

  // Credentials performs the single backend login; a preflight login would leave an orphan session.
  try {
    await signIn("credentials", { ...parsed.data, redirect: false });
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    const code = (error as AuthError & { code?: string }).code ?? "";
    return { error: LOGIN_ERRORS[code] ?? "Incorrect email or password. If you joined with Google, continue with Google instead." };
  }
  // The proxy sends accounts that have not finished onboarding there first.
  return { redirectTo: safeReturnPath(input.from) ?? "/dashboard" };
}

/** Connects the Google identity verified a moment ago to the existing account that owns this password, and signs in. */
export async function connectGoogleAction(input: { password: string; from?: string | null }): Promise<AuthActionResult> {
  if (typeof input.password !== "string" || !input.password) return { error: "Enter your password." };
  const from = safeReturnPath(input.from);
  const restart = { redirectTo: `/auth/login?error=google_connect_expired${from ? `&from=${encodeURIComponent(from)}` : ""}` };
  const store = await cookies();
  const challenge = store.get(GOOGLE_CONNECT_COOKIE)?.value;
  if (!challenge) return restart;
  const forget = () => store.set(GOOGLE_CONNECT_COOKIE, "", googleConnectCookieOptions(0));

  try {
    await signIn("google-connect", { challenge, password: input.password, redirect: false });
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    const code = (error as AuthError & { code?: string }).code ?? "";
    if (code === "expired") {
      forget();
      return restart;
    }
    if (code === "in_use") return { error: "This Google account is already connected to another Porisrom account." };
    return { error: LOGIN_ERRORS[code] ?? "That password isn’t right. Please try again." };
  }
  forget();
  return { redirectTo: from ?? "/dashboard" };
}

export async function signupAction(input: { email: string; password: string }): Promise<AuthActionResult> {
  const parsed = signupSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your details and try again." };

  let registration: { accessToken: string; refreshToken: string };
  try {
    registration = await backendFetch("/auth/signup", { method: "POST", body: parsed.data });
  } catch (error) {
    const status = error instanceof BackendApiError ? error.status : 503;
    if (status === 429) return { error: "Too many attempts. Wait a few minutes, then try again." };
    if (status >= 500) return { error: "We couldn’t create your account right now. Please try again in a moment." };
    // Deliberately the same for every rejection: it must not confirm that an email is registered.
    return { error: "We couldn’t create an account with these details. If you’ve used Porisrom before, log in or continue with Google." };
  }

  // Registration issues a backend session, but Auth.js establishes its own through Credentials: revoke the first.
  try {
    await backendFetch("/auth/logout", { method: "POST", accessToken: registration.accessToken, body: { refreshToken: registration.refreshToken } });
    await signIn("credentials", { ...parsed.data, redirect: false });
  } catch {
    return { error: "Your account was created, but we couldn’t sign you in. Please log in." };
  }
  return { redirectTo: "/onboarding" };
}
