import { redirect } from "next/navigation";
import Link from "next/link";

import { auth } from "@/auth";
import { getFinancialHistoryAction } from "@/app/work-assignments/actions";
import { FinancialHistory } from "@/components/dashboard/financial-history";
import styles from "./payments.module.css";

export default async function ClientPaymentsPage() {
  const session = await auth();
  if (!session?.accessToken || session.user.role !== "client") redirect("/auth/login");
  const data = await getFinancialHistoryAction().catch(() => null);
  if (!data) return <main className={styles.page}><header className={styles.header}><div className={styles.headerText}><p>CLIENT WORKSPACE</p><h1>Payments</h1><span>Verified spending, pending payments, and current work value.</span></div></header><section className={`${styles.card} ${styles.initialError}`} role="alert"><h2>Payment history unavailable</h2><p>We couldn&apos;t load your payment history. Please try again.</p><Link className={styles.refresh} href="/dashboard/client/payments">Retry</Link></section></main>;
  return <FinancialHistory initialData={data} accessToken={session.accessToken} clientPresentation />;
}
