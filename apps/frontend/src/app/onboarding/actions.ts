"use server";

import { auth } from "@/auth";
import { backendFetch, BackendApiError, getBackendUrl } from "@/lib/backend-api";
import type { OnboardingRole } from "@/lib/onboarding-types";

function dashboardPathFor(role: OnboardingRole) {
  return role === "freelancer" ? "/dashboard/freelancer" : "/dashboard/client";
}

export type SubmitFreelancerProfileInput = {
  name: string;
  phone: string;
  about: string;
  address: string;
  state: string;
  district: string;
  language: string;
  experience: string;
  categoryIds: string[];
  skillIds: string[];
  customSkillNames: string[];
  customProfessionNames: string[];
  links: string[];
};

export async function saveFreelancerDraftAction(data: Omit<SubmitFreelancerProfileInput, "links">): Promise<{ saved: true } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken || session.user.role !== "freelancer") return { error: "You need a freelancer account to save your profile." };
  try {
    await backendFetch("/freelancers/me/draft", { method: "PATCH", accessToken: session.accessToken, body: { name: data.name.trim() || undefined, phone: data.phone, bio: data.about, address: data.address, state: data.state, district: data.district, languages: data.language ? [data.language] : [], experienceLevel: data.experience, categoryIds: data.categoryIds, customProfessionNames: data.customProfessionNames, skillIds: data.skillIds, customSkillNames: data.customSkillNames } });
    return { saved: true };
  } catch { return { error: "Could not save your profile. Check your phone number and try again." }; }
}

export async function finishFreelancerOnboardingAction(): Promise<{ completed: true } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken || session.user.role !== "freelancer") return { error: "You need a freelancer account to continue." };
  try { await backendFetch("/freelancers/me/complete-onboarding", { method: "POST", accessToken: session.accessToken }); return { completed: true }; }
  catch { return { error: "Add a valid phone number, full name and category before finishing." }; }
}

export async function savePortfolioLinksAction(links: string[]): Promise<{ saved: true } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken || session.user.role !== "freelancer") return { error: "You need a freelancer account to save your work." };
  const urls = [...new Set(links.map(link => link.trim()).filter(Boolean))];
  for (const link of urls) {
    try { const url = new URL(link); if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("invalid"); }
    catch { return { error: "Enter a valid HTTP or HTTPS portfolio link." }; }
  }
  try {
    const profile = await backendFetch<{ portfolioItems: { id: string; type: string; url: string }[] }>("/freelancers/me", { accessToken: session.accessToken });
    const existing = profile.portfolioItems.filter(item => item.type === "link");
    for (const url of urls.filter(link => !existing.some(item => item.url === link))) {
      await backendFetch("/freelancers/me/portfolio", { method: "POST", accessToken: session.accessToken, body: { title: "Portfolio link", type: "link", url } });
    }
    for (const item of existing.filter(item => !urls.includes(item.url))) {
      await backendFetch(`/freelancers/me/portfolio/${encodeURIComponent(item.id)}`, { method: "DELETE", accessToken: session.accessToken });
    }
    return { saved: true };
  } catch { return { error: "Could not save your portfolio links. Please try again." }; }
}

export type SubmitCompanyProfileInput = {
  companyName: string;
  phone: string;
  about: string;
  address: string;
  state: string;
  categoryIds: string[];
};

export async function completeOnboardingAction(
  role: OnboardingRole,
  data: SubmitFreelancerProfileInput | SubmitCompanyProfileInput,
): Promise<{ redirectTo: string } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken) {
    return { error: "You need to be logged in to continue." };
  }

  try {
    if (role === "freelancer") {
      const freelancerData = data as SubmitFreelancerProfileInput;
      await backendFetch("/freelancers/me/draft", {
        method: "PATCH",
        accessToken: session.accessToken,
        body: {
          name: freelancerData.name,
          phone: freelancerData.phone,
          bio: freelancerData.about,
          address: freelancerData.address,
          state: freelancerData.state,
          district: freelancerData.district,
          languages: freelancerData.language ? [freelancerData.language] : [],
          experienceLevel: freelancerData.experience,
          categoryIds: freelancerData.categoryIds,
          customProfessionNames: freelancerData.customProfessionNames,
          skillIds: freelancerData.skillIds,
          customSkillNames: freelancerData.customSkillNames,
        },
      });

      // Portfolio is deliberately link-based in V1; each public URL is saved directly.
      for (const link of [...new Set(freelancerData.links.map((link) => link.trim()).filter(Boolean))]) {
        await backendFetch("/freelancers/me/portfolio", {
          method: "POST",
          accessToken: session.accessToken,
          body: { title: "Portfolio link", type: "link", url: link },
        });
      }
    } else {
      const companyData = data as SubmitCompanyProfileInput;
      await backendFetch("/companies/me", {
        method: "PATCH",
        accessToken: session.accessToken,
        body: {
          companyName: companyData.companyName,
          phone: companyData.phone,
          about: companyData.about,
          address: companyData.address,
          state: companyData.state,
          categoryIds: companyData.categoryIds,
        },
      });
    }
  } catch (error) {
    if (error instanceof BackendApiError && error.status === 400) return { error: error.message };
    return { error: "Something went wrong while saving your profile. Please try again." };
  }

  return { redirectTo: dashboardPathFor(role) };
}

export async function uploadIdentityDocumentAction(
  formData: FormData,
): Promise<{ status: "pending" } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken) return { error: "You need to be logged in to continue." };

  try {
    const response = await fetch(`${getBackendUrl()}/freelancers/me/identity-document`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.accessToken}` },
      body: formData,
      cache: "no-store",
    });
    const body = (await response.json().catch(() => null)) as { status?: "pending"; message?: string | string[] } | null;
    if (!response.ok || body?.status !== "pending") {
      const message = Array.isArray(body?.message) ? body.message[0] : body?.message;
      return { error: message ?? "We couldn't submit your identity document. Please try again." };
    }
    return { status: "pending" };
  } catch {
    return { error: "We couldn't submit your identity document. Please try again." };
  }
}

export async function uploadFreelancerProfilePhotoAction(
  formData: FormData,
): Promise<{ profilePhotoUrl: string } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken) return { error: "You need to be logged in to continue." };

  try {
    const response = await fetch(`${getBackendUrl()}/freelancers/me/profile-photo`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.accessToken}` },
      body: formData,
      cache: "no-store",
    });
    const body = (await response.json().catch(() => null)) as { profilePhotoUrl?: string; message?: string | string[] } | null;
    if (!response.ok || !body?.profilePhotoUrl) {
      const message = Array.isArray(body?.message) ? body.message[0] : body?.message;
      return { error: message ?? "We couldn't upload your profile photo. Please try again." };
    }
    return { profilePhotoUrl: body.profilePhotoUrl };
  } catch {
    return { error: "We couldn't upload your profile photo. Please try again." };
  }
}

export async function uploadCompanyLogoAction(
  formData: FormData,
): Promise<{ logoUrl: string } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken) return { error: "You need to be logged in to continue." };

  try {
    const response = await fetch(`${getBackendUrl()}/companies/me/logo`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.accessToken}` },
      body: formData,
      cache: "no-store",
    });
    const body = (await response.json().catch(() => null)) as { logoUrl?: string; message?: string | string[] } | null;
    if (!response.ok || !body?.logoUrl) {
      const message = Array.isArray(body?.message) ? body.message[0] : body?.message;
      return { error: message ?? "We couldn't upload your business photo. Please try again." };
    }
    return { logoUrl: body.logoUrl };
  } catch {
    return { error: "We couldn't upload your business photo. Please try again." };
  }
}

export async function uploadCompanyDocumentsAction(
  formData: FormData,
): Promise<{ documents: { id: string; type: string; uploadStatus: string }[] } | { error: string }> {
  const session = await auth();
  if (!session?.accessToken) return { error: "You need to be logged in to continue." };

  try {
    const response = await fetch(`${getBackendUrl()}/companies/me/documents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.accessToken}` },
      body: formData,
      cache: "no-store",
    });
    const body = (await response.json().catch(() => null)) as {
      documents?: { id: string; type: string; uploadStatus: string }[];
      message?: string | string[];
    } | null;
    if (!response.ok || !body?.documents) {
      const message = Array.isArray(body?.message) ? body.message[0] : body?.message;
      return { error: message ?? "We couldn't upload your company documents. Please try again." };
    }
    return { documents: body.documents };
  } catch {
    return { error: "We couldn't upload your company documents. Please try again." };
  }
}
