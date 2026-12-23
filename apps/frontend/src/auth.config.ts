import type { JWT } from "next-auth/jwt";
import type { NextAuthConfig } from "next-auth";

import { backendFetch, BackendApiError } from "@/lib/backend-api";
import { authLogger } from "@/lib/auth-logger";
import { createRefreshCoordinator } from "@/lib/refresh-coordinator";

type RefreshResult = {
  accessToken: string;
  refreshToken: string;
  user?: { name: string; role: "freelancer" | "client" | "admin" | null; isOnboarded: boolean };
};

const coordinateRefresh = createRefreshCoordinator<RefreshResult>();

const ACCESS_TOKEN_LIFETIME_MS = 15 * 60 * 1000; // matches backend JWT_ACCESS_EXPIRES_IN
function accessExpiry(token: string) {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    if (typeof payload.exp === "number") return payload.exp * 1000;
  } catch { /* Synthetic/legacy responses use the existing fallback. */ }
  return Date.now() + ACCESS_TOKEN_LIFETIME_MS;
}

async function refreshAccessToken(token: JWT): Promise<JWT> {
  try {
    const result = await coordinateRefresh(token.refreshToken, () => backendFetch<RefreshResult>(
      "/auth/refresh",
      { method: "POST", body: { refreshToken: token.refreshToken } },
    ));

    return {
      ...token,
      // The backend owns these; renewing them here heals a session whose account was completed on another device.
      ...(result.user ? { name: result.user.name, role: result.user.role, isOnboarded: result.user.isOnboarded } : {}),
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      accessTokenExpires: accessExpiry(result.accessToken),
      error: undefined,
    };
  } catch (error) {
    // Only an explicit rejection ends the session. A rotation collision (409) or an unreachable backend is
    // retryable: the refresh token is still the current one, so the user must not be sent to log in again.
    if (error instanceof BackendApiError && (error.status === 401 || error.status === 403)) return { ...token, error: "RefreshFailed" };
    return { ...token, error: "RefreshPending" };
  }
}

export function createAuthConfig(allowRefresh = true): NextAuthConfig { return {
  // Never enable Auth.js debug output (it prints tokens/cookies) and never use its default logger (full error objects).
  debug: false,
  logger: authLogger,
  pages: {
    signIn: "/auth/login",
    error: "/auth/login",
  },
  session: {
    strategy: "jwt",
  },
  providers: [],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id as string;
        token.role = (user.role ?? null) as "freelancer" | "client" | "admin" | null;
        token.isOnboarded = user.isOnboarded as boolean;
        token.accessToken = user.accessToken as string;
        token.refreshToken = user.refreshToken as string;
        token.accessTokenExpires = accessExpiry(user.accessToken as string);
      }

      if (trigger === "update" && session) {
        const update = session as Partial<{
          name: string;
          role: "freelancer" | "client" | "admin" | null;
          isOnboarded: boolean;
        }>;
        if (typeof update.name === "string") token.name = update.name;
        if (update.role !== undefined) token.role = update.role;
        if (update.isOnboarded !== undefined) token.isOnboarded = update.isOnboarded;
      }

      if (token.accessTokenExpires && Date.now() < token.accessTokenExpires - (allowRefresh ? 30000 : 0)) {
        return token;
      }

      if (!allowRefresh) return { ...token, error: "RefreshPending" };
      return refreshAccessToken(token);
    },
    async session({ session, token }) {
      session.user.id = token.id as string;
      session.user.role = token.role as "freelancer" | "client" | "admin" | null;
      session.user.isOnboarded = token.isOnboarded as boolean;
      session.accessToken = token.accessToken as string;
      if (token.error) session.error = token.error;
      return session;
    },
  },
}; }

export const authConfig = createAuthConfig();
