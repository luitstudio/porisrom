import { cache } from "react";
import type { Session } from "next-auth";

import { auth } from "@/auth";
import { backendFetch, BackendApiError } from "@/lib/backend-api";

/** The current session when it is usable, otherwise null. Shared by a page and its metadata within one request. */
export const getViewer = cache(async (): Promise<Session | null> => {
  const session = await auth();
  return session?.user?.id && session.accessToken && !session.error ? session : null;
});

/**
 * Reads a public resource as the current viewer, so the backend can apply their blocks. Someone whose session was
 * revoked is simply a signed-out visitor here: public pages must keep working for them.
 */
export async function fetchAsViewer<T>(path: string): Promise<T> {
  const accessToken = (await getViewer())?.accessToken;
  try {
    return await backendFetch<T>(path, { accessToken });
  } catch (error) {
    if (accessToken && error instanceof BackendApiError && error.status === 401) return backendFetch<T>(path);
    throw error;
  }
}
