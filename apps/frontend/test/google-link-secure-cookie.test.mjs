import { describe, expect, it } from "vitest";
import { encode, getToken } from "next-auth/jwt";

describe("Google linking secure session retrieval", () => {
  it("decodes the production secure Auth.js session cookie", async () => {
    const secret = "test-google-link-session-secret-123456";
    const cookieName = "__Secure-authjs.session-token";

    const jwt = await encode({
      token: {
        id: "user-1",
        accessToken: "synthetic-backend-access-token",
      },
      secret,
      salt: cookieName,
    });

    const headers = new Headers({
      cookie: `${cookieName}=${jwt}`,
    });

    const decoded = await getToken({
      req: { headers },
      secret,
      secureCookie: (headers.get("cookie") ?? "").includes(cookieName),
    });

    expect(decoded?.id).toBe("user-1");
    expect(decoded?.accessToken).toBe("synthetic-backend-access-token");
  });
});
