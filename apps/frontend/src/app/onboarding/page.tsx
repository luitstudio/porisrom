import type { Metadata } from "next";

import { redirect } from "next/navigation";

import { DashboardGateError } from "@/components/dashboard/dashboard-gate-error";
import { AccountActivation } from "@/components/onboarding/account-activation";
import { CurrentUserGateUnavailableError } from "@/lib/bounded-current-user";
import { getDashboardGate } from "@/lib/dashboard-user";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { ClientOnboarding } from "@/components/onboarding/client-onboarding";
import { backendFetch, BackendApiError } from "@/lib/backend-api";
import type { TaxonomyItem, OnboardingDraft } from "@/lib/onboarding-types";

export const metadata: Metadata = {
  title: "Set up your profile — Porisrom",
};

export default async function OnboardingPage() {
  // The server already knows the account, so rendering never waits for the browser's own session request.
  let gate;
  try {
    gate = await getDashboardGate();
  } catch (error) {
    if (error instanceof CurrentUserGateUnavailableError) return <DashboardGateError />;
    throw error;
  }
  const { user, accessToken } = gate;
  if (!user || !accessToken) redirect("/auth/login");
  if (user.role === null) return <AccountActivation name={user.name} email={user.email} />;
  if (user.role === "admin") redirect("/");

  const [categories, freelancerSkills] =
    user.role === "freelancer"
      ? await Promise.all([
          backendFetch<TaxonomyItem[]>("/categories"),
          backendFetch<TaxonomyItem[]>("/skills"),
        ])
      : user.role === "client"
        ? [await backendFetch<TaxonomyItem[]>("/categories"), []]
        : [[], []];

  let draft: OnboardingDraft | undefined;
  try { draft = await backendFetch<OnboardingDraft>(user.role === "client" ? "/companies/me" : "/freelancers/me", { accessToken }); }
  catch (error) { if (!(error instanceof BackendApiError && error.status === 404)) throw error; }
  if (process.env.PORISROM_CLIENT_ONBOARDING_V4 === "true" && user.role === "client") {
    return <ClientOnboarding draft={draft} email={user.email} name={user.name} />;
  }
  return (
    <OnboardingWizard
      role={user.role}
      user={{ name: user.name, email: user.email }}
      draft={draft}
      freelancerCategories={categories}
      freelancerSkills={freelancerSkills}
      companyCategories={categories}
    />
  );
}
