// Auth.js logger that can never write OAuth state, PKCE verifiers, nonces, cookies, tokens, provider responses or
// stack traces. The default logger prints the whole Error (including `cause`, which may carry provider responses and
// request details). Only allowlisted, non-sensitive identifiers are emitted; everything else is dropped.
const SAFE_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

function safe(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_IDENTIFIER.test(value) ? value : undefined;
}

export const authLogger = {
  error(error: unknown) {
    const candidate = error as { name?: unknown; type?: unknown } | null;
    // `type` is Auth.js' own error code (for example "OAuthCallbackError" or "InvalidCheck"); the message is never logged.
    console.error(JSON.stringify({ event: "authjs_error", name: safe(candidate?.name) ?? "Error", type: safe(candidate?.type) }));
  },
  warn(code: unknown) {
    console.warn(JSON.stringify({ event: "authjs_warning", code: safe(code) ?? "unknown" }));
  },
  // Debug output carries tokens and cookies; it is always discarded.
  debug() {},
};
