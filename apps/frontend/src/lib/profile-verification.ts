import { backendFetch } from "@/lib/backend-api";
import type { ProfileVerificationStatus } from "@/components/dashboard/profile-verification-card";

export async function getProfileVerification(role: "freelancer" | "client", accessToken: string): Promise<ProfileVerificationStatus | null> {
  try {
    const profile = await backendFetch<{ verificationStatus: string }>(role === "freelancer" ? "/freelancers/me" : "/companies/me", { accessToken });
    return profile.verificationStatus === "pending" || profile.verificationStatus === "approved" || profile.verificationStatus === "rejected" ? profile.verificationStatus : null;
  } catch {
    return null;
  }
}
