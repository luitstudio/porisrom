import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { WorkspaceFrame } from "@/components/dashboard/client/workspace-frame";
import { getCurrentUser } from "@/lib/current-user";
import { backendFetch } from "@/lib/backend-api";

export default async function ClientDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  const session = await auth();
  if (!user) redirect("/auth/login");
  if (!session?.accessToken) redirect("/auth/login");
  if (!user.role) redirect("/onboarding");
  if (user.role === "admin") redirect("/");
  if (user.role === "freelancer") redirect("/dashboard/freelancer");

  const profile = await backendFetch<{ clientType?: "company" | "individual" | null }>("/companies/me", { accessToken: session.accessToken }).catch(() => null);
  return <WorkspaceFrame accessToken={session.accessToken} name={user.name} clientType={profile?.clientType ?? null}>{children}</WorkspaceFrame>;
}
