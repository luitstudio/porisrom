import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { getFinancialHistoryAction } from "@/app/work-assignments/actions";
import { FinancialHistory } from "@/components/dashboard/financial-history";
import styles from "./earnings.module.css";

export default async function EarningsPage() {
  const session = await auth();
  if (!session?.accessToken || session.user.role !== "freelancer") redirect("/auth/login");
  return (
    <main className={styles.page}>
      <FinancialHistory initialData={await getFinancialHistoryAction()} accessToken={session.accessToken} freelancerPresentation />
    </main>
  );
}
