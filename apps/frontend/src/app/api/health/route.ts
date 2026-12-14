// Liveness for the container healthcheck and the deployment smoke test. Deliberately dependency-free: it does not
// call the backend, read a session, or touch cookies, so it cannot be slowed or broken by anything but this process.
// It is excluded from src/proxy.ts (see `config.matcher`) because the proxy validates the HTTP Host against the
// public production hostnames, and a loopback probe legitimately has none of them. Readiness of the whole stack is
// the backend's /health/ready; this only proves that the Next.js server answers.
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store", "Content-Type": "application/json" };

export function GET() {
  return new Response(JSON.stringify({ status: "ok" }), { status: 200, headers });
}

export function HEAD() {
  return new Response(null, { status: 200, headers });
}
