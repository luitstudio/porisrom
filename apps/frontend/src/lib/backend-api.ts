import { backendOrigin } from "./deployment-origin";

const LOCAL_BACKEND_URL = "http://localhost:4000";

export function getBackendUrl() {
  const configuredUrl = process.env.BACKEND_URL?.trim();
  if (configuredUrl) return backendOrigin(configuredUrl, "BACKEND_URL");
  if (process.env.NODE_ENV === "production") {
    throw new Error("BACKEND_URL must be configured in production");
  }
  return LOCAL_BACKEND_URL;
}

export class BackendApiError extends Error {
  status: number;
  /** Parsed response body. May hold credentials (such as a link challenge): never log it. */
  data: unknown;

  constructor(status: number, message: string, data: unknown = null) {
    super(message);
    this.status = status;
    // Not enumerable, so generic error printing leaves it out.
    Object.defineProperty(this, "data", { value: data, enumerable: false });
  }
}

// Upper bound for every server-to-server call, so an unresponsive backend becomes a retryable error instead of a
// page that stays on its loading skeleton.
const BACKEND_TIMEOUT_MS = 15_000;

type BackendFetchOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  accessToken?: string;
  signal?: AbortSignal;
};

function extractMessage(data: unknown): string {
  if (data && typeof data === "object" && "message" in data) {
    const message = (data as { message: unknown }).message;
    if (Array.isArray(message)) return String(message[0]);
    if (typeof message === "string") return message;
  }
  return "Request failed";
}

export async function backendFetch<T = unknown>(
  path: string,
  options: BackendFetchOptions = {},
): Promise<T> {
  const res = await fetch(`${getBackendUrl()}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
    signal: options.signal ?? AbortSignal.timeout(BACKEND_TIMEOUT_MS),
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new BackendApiError(res.status, extractMessage(data), data);
  }

  return data as T;
}
