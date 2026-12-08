"use server";

import { auth } from "@/auth";
import { backendFetch, BackendApiError } from "@/lib/backend-api";

export type ClientDraftInput = {
  clientType: "company" | "individual";
  name?: string;
  companyName?: string;
  contactPerson?: string;
  phone?: string;
  address?: string;
  state?: string;
  district?: string;
  businessCategory?: string;
  hiringPurpose?: string;
  websiteUrl?: string;
};

export async function saveClientDraftAction(input: ClientDraftInput): Promise<{ saved: true } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken || session.user.role !== "client") return { error: "Please sign in as a client." };
  try {
    await backendFetch("/companies/me/draft", { method: "PATCH", accessToken: session.accessToken, body: input });
    return { saved: true };
  } catch (error) {
    return { error: error instanceof BackendApiError && error.status === 400 ? error.message : "Could not save your profile. Please try again." };
  }
}

export async function finishClientOnboardingAction(): Promise<{ completed: true } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken || session.user.role !== "client") return { error: "Please sign in as a client." };
  try {
    await backendFetch("/companies/me/complete-onboarding", { method: "POST", accessToken: session.accessToken });
    return { completed: true };
  } catch (error) {
    return { error: error instanceof BackendApiError && error.status === 400 ? error.message : "Could not submit your profile. Please try again." };
  }
}
