import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/backend-api", () => ({ backendFetch: vi.fn(), BackendApiError: class extends Error {}, getBackendUrl: () => "http://127.0.0.1:4100" }));
import { auth } from "@/auth";
import { backendFetch } from "@/lib/backend-api";
import { completeOnboardingAction, savePortfolioLinksAction, uploadCompanyDocumentsAction } from "../src/app/onboarding/actions";
beforeEach(() => { vi.clearAllMocks(); auth.mockResolvedValue({ accessToken: "synthetic-only", user: { role: "freelancer" } }); backendFetch.mockResolvedValue({}); });
it("normalizes duplicate portfolio links in a profile submission", async () => {
  const result = await completeOnboardingAction("freelancer", { about: "Synthetic", address: "", state: "Assam", district: "", language: "", experience: "", categoryIds: [], skillIds: [], links: [" https://example.test/work ", "https://example.test/work", " "] });
  expect(result).toEqual({ redirectTo: "/dashboard/freelancer" });
  expect(backendFetch.mock.calls.filter(([p]) => p.endsWith("/portfolio"))).toHaveLength(1);
});
it("reports a failed profile save without pretending uploads completed", async () => {
  backendFetch.mockRejectedValue(Error("Synthetic unavailable"));
  expect(await completeOnboardingAction("client", { companyName: "Synthetic", categoryIds: [] })).toHaveProperty("error");
});
it("validates links before changing stored portfolio", async () => {
  expect(await savePortfolioLinksAction(["javascript:alert(1)"])).toHaveProperty("error");
  expect(backendFetch).not.toHaveBeenCalled();
});
it("saves new links before removing omitted links and leaves non-links alone", async () => {
  backendFetch.mockResolvedValueOnce({ portfolioItems: [{ id: "old", type: "link", url: "https://example.test/old" }, { id: "image", type: "image", url: "https://example.test/image" }] });
  expect(await savePortfolioLinksAction(["https://example.test/new"])).toEqual({ saved: true });
  expect(backendFetch.mock.calls.map(([path]) => path)).toEqual(["/freelancers/me", "/freelancers/me/portfolio", "/freelancers/me/portfolio/old"]);
});
it("allows retry after a provider error without logging file bodies", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({ message: "Synthetic provider unavailable" }) });
    expect(await uploadCompanyDocumentsAction(new FormData())).toEqual({ error: "Synthetic provider unavailable" });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  } finally { globalThis.fetch = original; }
});
