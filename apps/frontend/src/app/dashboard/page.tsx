import { redirect } from "next/navigation";

import { DashboardGateError } from "@/components/dashboard/dashboard-gate-error";
import { CurrentUserGateUnavailableError } from "@/lib/bounded-current-user";
import { getDashboardGate } from "@/lib/dashboard-user";

export default async function DashboardPage() {
  let user;
  try {
    ({ user } = await getDashboardGate());
  } catch (error) {
    if (error instanceof CurrentUserGateUnavailableError) return <DashboardGateError />;
    throw error;
  }
  if (!user) redirect("/auth/login");
  if (!user.role) redirect("/onboarding");
  if (user.role === "admin") redirect("/");

  redirect(user.role === "freelancer" ? "/dashboard/freelancer" : "/dashboard/client");
}
