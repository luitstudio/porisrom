import NextAuth, { CredentialsSignin } from "next-auth";
import { getToken } from "next-auth/jwt";
import { cookies } from "next/headers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";

import { createAuthConfig } from "@/auth.config";
import { backendFetch, BackendApiError } from "@/lib/backend-api";
import { googleFailurePath } from "@/lib/auth-errors";
import { classifyGoogleExchangeFailure, googleDiagnosticLogPayload } from "@/lib/google-auth-diagnostics";
import { GOOGLE_CONNECT_COOKIE, googleConnectCookieOptions, googleConnectPath, linkChallengeFrom, returnPathFromCallbackCookie } from "@/lib/google-connect";
import { googleLinkCompletionPath, resolveGoogleLinkCallback } from "@/lib/google-link-intent";
import { GOOGLE_OIDC_CHECKS } from "@/lib/google-oidc-security";
import { writeLocalGoogleAuthDiagnostic } from "@/lib/local-google-auth-diagnostics";

type LoginResponse = {
  user: {
    id: string;
    name: string;
    email: string;
    role: "freelancer" | "client" | "admin" | null;
    isOnboarded: boolean;
    profileCompleteness: number;
  };
  accessToken: string;
  refreshToken: string;
};

function sessionUser({ user, accessToken, refreshToken }: LoginResponse) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, isOnboarded: user.isOnboarded, accessToken, refreshToken };
}

/** Tells the login form why a sign-in failed, without distinguishing an unknown email from a wrong password. */
class LoginRejected extends CredentialsSignin {
  constructor(code: "invalid" | "inactive" | "rate_limited" | "unavailable" | "expired" | "in_use") {
    super();
    this.code = code;
  }
}

export const { handlers, auth, signIn, signOut, unstable_update } = NextAuth((request) => ({
  ...createAuthConfig(Boolean(request)),
  providers: [
    Credentials({
      credentials: {
        email: {},
        password: {},
      },
      async authorize(credentials) {
        const email = credentials?.email;
        const password = credentials?.password;

        if (typeof email !== "string" || typeof password !== "string") {
          return null;
        }

        try {
          const result = await backendFetch<LoginResponse>("/auth/login", {
            method: "POST",
            body: { email: email.toLowerCase(), password },
          });

          return sessionUser(result);
        } catch (error) {
          const status = error instanceof BackendApiError ? error.status : 503;
          if (status === 403) throw new LoginRejected("inactive");
          if (status === 429) throw new LoginRejected("rate_limited");
          if (status >= 500) {
            console.error("Backend login failed during authorize()");
            throw new LoginRejected("unavailable");
          }
          throw new LoginRejected("invalid");
        }
      },
    }),
    // Finishes a Google sign-in for an existing password account; the backend validates the challenge and the password.
    Credentials({
      id: "google-connect",
      credentials: { challenge: {}, password: {} },
      async authorize({ challenge, password }) {
        if (typeof challenge !== "string" || typeof password !== "string") return null;
        try {
          return sessionUser(await backendFetch<LoginResponse>("/auth/google/connect", { method: "POST", body: { challenge, password } }));
        } catch (error) {
          const status = error instanceof BackendApiError ? error.status : 503;
          if (status === 401) throw new LoginRejected("invalid");
          if (status === 403) throw new LoginRejected("inactive");
          if (status === 409) throw new LoginRejected("in_use");
          if (status === 429) throw new LoginRejected("rate_limited");
          throw new LoginRejected(status >= 500 ? "unavailable" : "expired");
        }
      },
    }),
    Google({ checks: [...GOOGLE_OIDC_CHECKS] }),
  ],
  callbacks: {
    ...createAuthConfig(Boolean(request)).callbacks,
    async signIn({ user, account }) {
      if (account?.provider !== "google") return true;
      const linkIntentCookie = request?.headers.get("cookie")?.split(";")
        .map((value) => value.trim().split("=", 2))
        .find(([name]) => name === "porisrom_google_link_intent")?.[1];
      const authToken = linkIntentCookie
        ? await getToken({ req: { headers: request!.headers }, secret: process.env.AUTH_SECRET, secureCookie: (request!.headers.get("cookie") ?? "").includes("__Secure-authjs.session-token") })
        : null;
      const linkFlow = resolveGoogleLinkCallback(linkIntentCookie, authToken?.accessToken);
      if (linkFlow.kind === "result") return googleLinkCompletionPath(linkFlow.result);
      if (linkFlow.kind === "link") {
        if (!account.id_token) return googleLinkCompletionPath("invalid_identity");
        try {
          await backendFetch("/auth/google/link", { method: "POST", accessToken: authToken?.accessToken as string, body: { idToken: account.id_token, linkIntentNonce: linkFlow.intent.nonce } });
          return googleLinkCompletionPath("linked");
        } catch (error) {
          if (error instanceof BackendApiError) {
            if (error.status === 409 && error.message === "This Google account is linked to another user") return googleLinkCompletionPath("identity_in_use");
            if (error.status === 409 && error.message === "Google email must match the signed-in account email") return googleLinkCompletionPath("email_mismatch");
            if (error.status === 403 && error.message === "Account is not active") return googleLinkCompletionPath("inactive");
            if (error.status === 401) return googleLinkCompletionPath("invalid_identity");
          }
          return googleLinkCompletionPath("unavailable");
        }
      }
      if (!account.id_token) {
        const diagnostic = { event: "google_identity_token_missing" } as const;
        console.warn(JSON.stringify(diagnostic));
        await writeLocalGoogleAuthDiagnostic(diagnostic);
        return googleFailurePath("invalid_or_unverified_google_identity");
      }
      try {
        const result = await backendFetch<LoginResponse>("/auth/google", {
          method: "POST",
          body: { idToken: account.id_token },
        });
        Object.assign(user, sessionUser(result));
        return true;
      } catch (error) {
        const diagnostic = classifyGoogleExchangeFailure(error);
        console.warn(googleDiagnosticLogPayload(diagnostic));
        await writeLocalGoogleAuthDiagnostic(diagnostic);
        const challenge = error instanceof BackendApiError && error.status === 409 ? linkChallengeFrom(error.data) : null;
        if (challenge) {
          (await cookies()).set(GOOGLE_CONNECT_COOKIE, challenge, googleConnectCookieOptions());
          return googleConnectPath(returnPathFromCallbackCookie(request?.headers.get("cookie")));
        }
        return googleFailurePath(diagnostic.category);
      }
    },
  },
}));
