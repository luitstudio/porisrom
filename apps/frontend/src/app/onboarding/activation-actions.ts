"use server";

import { z } from "zod";

import { auth, unstable_update } from "@/auth";
import { BackendApiError, backendFetch } from "@/lib/backend-api";
import type { CurrentUser } from "@/lib/current-user";

const schema = z.object({
  name: z.string().trim().min(2, "Enter your full name.").max(100, "Use 100 characters or fewer."),
  role: z.enum(["freelancer", "client"], { message: "Choose how you’ll use Porisrom." }),
  acceptedTerms: z.literal(true, { message: "Accept the Terms and Privacy Policy to continue." }),
});

export type ActivationInput = { name: string; role: "freelancer" | "client" | null; acceptedTerms: boolean };
export type ActivationResult = { redirectTo: string } | { error: string; field?: "name" | "role" | "acceptedTerms" };

/** Confirms the name, account type and legal consent of a signed-in account that has none yet. */
export async function activateAccountAction(input: ActivationInput): Promise<ActivationResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: issue.message, field: issue.path[0] as "name" | "role" | "acceptedTerms" };
  }
  const session = await auth();
  if (!session?.accessToken || session.error) return { error: "Your session expired. Log in again to continue." };

  let user: CurrentUser;
  try {
    user = await backendFetch<CurrentUser>("/auth/activate", { method: "POST", accessToken: session.accessToken, body: parsed.data });
  } catch (error) {
    if (!(error instanceof BackendApiError) || error.status !== 409) {
      return { error: "We couldn’t save your details. Please try again." };
    }
    // Already completed in another tab or device: continue with the account as it is.
    try { user = await backendFetch<CurrentUser>("/auth/me", { accessToken: session.accessToken }); }
    catch { return { error: "We couldn’t load your account. Please try again." }; }
  }
  await unstable_update({ name: user.name, role: user.role, isOnboarded: user.isOnboarded } as Parameters<typeof unstable_update>[0]);
  return { redirectTo: user.isOnboarded ? "/dashboard" : "/onboarding" };
}
