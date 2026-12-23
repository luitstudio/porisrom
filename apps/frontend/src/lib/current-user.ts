import { auth } from "@/auth";
import { backendFetch, BackendApiError } from "@/lib/backend-api";

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: "freelancer" | "client" | "admin" | null;
  isOnboarded: boolean;
  profileCompleteness: number;
};

function resolveProfileCompleteness(user: CurrentUser) {
  return Math.max(0, Math.min(100, user.profileCompleteness));
}

export type CurrentUserOptions = { signal?: AbortSignal; throwOnFailure?: boolean };

export type CurrentUserContext = { user: CurrentUser | null; accessToken: string | null };

export async function getCurrentUserContext(options: CurrentUserOptions = {}): Promise<CurrentUserContext> {
  try {
    const session = await auth();
    if (session?.error === "RefreshPending") throw new Error("Session refresh is still in progress");
    if (!session?.accessToken || session.error) return { user: null, accessToken: null };
    const user = await backendFetch<CurrentUser>("/auth/me", { accessToken: session.accessToken, signal: options.signal });
    return { user: { ...user, profileCompleteness: resolveProfileCompleteness(user) }, accessToken: session.accessToken };
  } catch (error) {
    // A rejected session is an answer (log in again), not an outage to retry.
    if (error instanceof BackendApiError && error.status === 401) return { user: null, accessToken: null };
    if (options.throwOnFailure) throw new Error("Current user request failed");
    return { user: null, accessToken: null };
  }
}

export async function getCurrentUser(options: CurrentUserOptions = {}): Promise<CurrentUser | null> {
  return (await getCurrentUserContext(options)).user;
}
