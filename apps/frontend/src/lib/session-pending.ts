import { NextResponse } from "next/server";

export const SESSION_PENDING_HEADER = "x-porisrom-session-pending";

const RETRY_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="2"><title>Reconnecting — Porisrom</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f8fafc;color:#171923;font:16px/1.5 system-ui,sans-serif}main{max-width:22rem;padding:1.5rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:0 0 1.25rem;color:#667085;font-size:.9rem}a{display:inline-block;padding:.65rem 1.25rem;border-radius:.6rem;background:#645eee;color:#fff;text-decoration:none;font-weight:500}</style></head><body><main role="status"><h1>Reconnecting your session</h1><p>This usually takes a moment. The page will continue automatically.</p><a href="">Try again</a></main></body></html>`;

/**
 * Another request is renewing this session, or the backend is briefly unreachable. A page navigation gets a small
 * page that retries itself; programmatic callers keep the machine-readable response.
 */
export function refreshPendingResponse(request: { method: string; headers: Headers }) {
  const init = { status: 409, headers: { "Retry-After": "1", "Cache-Control": "no-store" } };
  const isDocument = request.method === "GET" && !request.headers.has("rsc") && (request.headers.get("accept") ?? "").includes("text/html");
  if (!isDocument) return NextResponse.json({ message: "Session refresh in progress. Retry shortly." }, init);
  return new NextResponse(RETRY_PAGE, { ...init, headers: { ...init.headers, "Content-Type": "text/html; charset=utf-8" } });
}
