import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/backend-api", () => ({ backendFetch: vi.fn(), BackendApiError: class extends Error { constructor(status) { super(); this.status = status; } } }));
import { auth } from "@/auth";
import { backendFetch, BackendApiError } from "@/lib/backend-api";
import { fetchAsViewer } from "../src/lib/viewer";
const session = { user: { id: "u", role: "client" }, accessToken: "synthetic" };
beforeEach(() => vi.resetAllMocks());

it("identifies a signed-in viewer so their blocks apply", async () => {
  auth.mockResolvedValue(session);
  await fetchAsViewer("/freelancers/a");
  expect(backendFetch).toHaveBeenCalledWith("/freelancers/a", { accessToken: "synthetic" });
});
it("serves signed-out visitors and revoked sessions the public page", async () => {
  auth.mockResolvedValue(null);
  await fetchAsViewer("/freelancers/a");
  expect(backendFetch).toHaveBeenLastCalledWith("/freelancers/a", { accessToken: undefined });
  auth.mockResolvedValue(session);
  backendFetch.mockRejectedValueOnce(new BackendApiError(401)).mockResolvedValueOnce("public");
  expect(await fetchAsViewer("/freelancers/a")).toBe("public");
});
it("does not turn a block or an outage into an anonymous retry", async () => {
  auth.mockResolvedValue(session);
  for (const status of [404, 503]) {
    backendFetch.mockClear().mockRejectedValueOnce(new BackendApiError(status));
    await expect(fetchAsViewer("/freelancers/a")).rejects.toMatchObject({ status });
    expect(backendFetch).toHaveBeenCalledTimes(1);
  }
});
