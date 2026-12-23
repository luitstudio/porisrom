import { redirect } from "next/navigation";

import { WorkspaceFrame } from "@/components/dashboard/client/workspace-frame";
import { DashboardGateError } from "@/components/dashboard/dashboard-gate-error";
import { CurrentUserGateUnavailableError } from "@/lib/bounded-current-user";
import { getDashboardGate } from "@/lib/dashboard-user";
import { backendFetch } from "@/lib/backend-api";

export default async function ClientDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let gate;
  try {
    gate = await getDashboardGate();
  } catch (error) {
    if (error instanceof CurrentUserGateUnavailableError) return <DashboardGateError />;
    throw error;
  }
  const { user, accessToken } = gate;
  if (!user) redirect("/auth/login");
  if (!accessToken) redirect("/auth/login");
  if (!user.role) redirect("/onboarding");
  if (user.role === "admin") redirect("/");
  if (user.role === "freelancer") redirect("/dashboard/freelancer");

  const profile = await backendFetch<{ clientType?: "company" | "individual" | null }>("/companies/me", { accessToken }).catch(() => null);
  return <WorkspaceFrame accessToken={accessToken} name={user.name} clientType={profile?.clientType ?? null}>{children}</WorkspaceFrame>;
}
