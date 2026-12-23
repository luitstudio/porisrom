import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/auth", () => ({ auth: vi.fn(), unstable_update: vi.fn() }));
vi.mock("@/lib/backend-api", () => ({ backendFetch: vi.fn(), BackendApiError: class extends Error { constructor(status, message) { super(message); this.status = status; } } }));
import { auth, unstable_update } from "@/auth";
import { backendFetch, BackendApiError } from "@/lib/backend-api";
import { activateAccountAction } from "../src/app/onboarding/activation-actions";
const input = { name: " Synthetic User ", role: "client", acceptedTerms: true };
beforeEach(() => { vi.resetAllMocks(); auth.mockResolvedValue({ accessToken: "synthetic", user: { role: null } }); });

it("requires a name, an account type and consent before contacting the backend", async () => {
  expect(await activateAccountAction({ ...input, name: " " })).toMatchObject({ field: "name" });
  expect(await activateAccountAction({ ...input, role: null })).toMatchObject({ field: "role" });
  expect(await activateAccountAction({ ...input, role: "admin" })).toMatchObject({ field: "role" });
  expect(await activateAccountAction({ ...input, acceptedTerms: false })).toMatchObject({ field: "acceptedTerms" });
  expect(backendFetch).not.toHaveBeenCalled();
});
it("activates once, stores the role in the session and continues to role onboarding", async () => {
  backendFetch.mockResolvedValue({ name: "Synthetic User", role: "client", isOnboarded: false });
  expect(await activateAccountAction(input)).toEqual({ redirectTo: "/onboarding" });
  expect(backendFetch).toHaveBeenCalledWith("/auth/activate", { method: "POST", accessToken: "synthetic", body: { name: "Synthetic User", role: "client", acceptedTerms: true } });
  expect(unstable_update).toHaveBeenCalledWith({ name: "Synthetic User", role: "client", isOnboarded: false });
});
it("keeps the existing account type when another tab already finished", async () => {
  backendFetch.mockRejectedValueOnce(new BackendApiError(409, "done")).mockResolvedValueOnce({ name: "S", role: "freelancer", isOnboarded: true });
  expect(await activateAccountAction(input)).toEqual({ redirectTo: "/dashboard" });
  expect(unstable_update).toHaveBeenCalledWith(expect.objectContaining({ role: "freelancer" }));
});
it("reports a failure without changing the session", async () => {
  backendFetch.mockRejectedValue(new Error("offline"));
  expect(await activateAccountAction(input)).toHaveProperty("error");
  expect(unstable_update).not.toHaveBeenCalled();
});
