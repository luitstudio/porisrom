import { describe, expect, it } from "vitest";
import nextConfig, { securityHeaders } from "../next.config.ts";

describe("marketplace security header baseline", () => {
  it("applies the baseline to every route and hides the framework banner", async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    const rules = await nextConfig.headers();
    expect(rules).toEqual([{ source: "/:path*", headers: securityHeaders }]);
    const byName = Object.fromEntries(securityHeaders.map(({ key, value }) => [key, value]));
    expect(byName["X-Content-Type-Options"]).toBe("nosniff");
    expect(byName["X-Frame-Options"]).toBe("DENY");
    expect(byName["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(byName["Permissions-Policy"]).toContain("camera=()");
  });

  it("does not ship untested HSTS or CSP policies", () => {
    const names = securityHeaders.map(({ key }) => key.toLowerCase());
    expect(names).not.toContain("strict-transport-security");
    expect(names).not.toContain("content-security-policy");
  });
});
