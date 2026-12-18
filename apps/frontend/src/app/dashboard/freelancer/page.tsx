import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, BriefcaseBusiness, CheckCircle2, ClipboardList, Image as ImageIcon, MessageSquare, Settings, ShieldCheck, Clock3, ShieldAlert, Star, Users, WalletCards } from "lucide-react";

import { listConnectionsAction } from "@/app/connections/actions";
import { listConversationsAction } from "@/app/messages/actions";
import { getFreelancerReviewDashboardAction } from "@/app/reviews/actions";
import { getFinancialHistoryAction, listWorkAssignmentsAction } from "@/app/work-assignments/actions";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Progress } from "@/components/ui/progress";
import { getFreelancerDashboardGate } from "@/lib/freelancer-dashboard-user";
import { ProfileVerificationCard } from "@/components/dashboard/profile-verification-card";
import { VerificationFocusRefresh } from "@/components/dashboard/verification-focus-refresh";
import { getProfileVerification } from "@/lib/profile-verification";
import { NotificationBell } from "@/components/notifications/notification-bell";
import styles from "./freelancer-shell.module.css";

const ACTIONS = [
  ["Messages & connections", "Client requests and conversations", "/dashboard/freelancer/messages", MessageSquare],
  ["Find clients", "Discover new opportunities", "/companies", BriefcaseBusiness],
  ["Portfolio", "Manage your project links", "/dashboard/freelancer/portfolio", ImageIcon],
  ["Profile settings", "Keep your details current", "/dashboard/freelancer/settings", Settings],
] as const;
const TERMINAL = new Set(["completed", "cancelled", "rejected"]);
const DASHBOARD_DATA_TIMEOUT_MS = 8_000;

function money(value: number, currency = "INR") { return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(value); }
function greeting(hour: number) { return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"; }
function initials(name: string) { return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase(); }
async function withDashboardTimeout<T>(request: Promise<T>, fallback: T): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request.catch(() => fallback),
      new Promise<T>((resolve) => { timeout = setTimeout(() => resolve(fallback), DASHBOARD_DATA_TIMEOUT_MS); }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export default async function FreelancerDashboardPage() {
  const { user, accessToken } = await getFreelancerDashboardGate();
  if (!user) redirect("/auth/login");
  const verificationStatus = accessToken ? await getProfileVerification("freelancer", accessToken) : null;
  const [connectionResult, conversationResult, financial, reviews] = await Promise.all([
    withDashboardTimeout(listConnectionsAction(), null), withDashboardTimeout(listConversationsAction(), null), withDashboardTimeout(getFinancialHistoryAction(), null), withDashboardTimeout(getFreelancerReviewDashboardAction(), null),
  ]);
  const connections = connectionResult ?? [];
  const conversations = conversationResult ?? [];
  const work = (await Promise.all(conversations.map((conversation) => withDashboardTimeout(listWorkAssignmentsAction(conversation.id), [])))).flat();
  const activeWork = work.filter(({ status }) => !TERMINAL.has(status));
  const activeConnections = connections.filter(({ status }) => status === "accepted");
  const incoming = connections.filter(({ status, receiverId }) => status === "pending" && receiverId === user.id);
  const currency = financial?.history[0]?.currency ?? "INR";
  const hasReviews = reviews && !reviews.profileMissing && reviews.ratingCount > 0;

  return <main className={styles.dashboard}><VerificationFocusRefresh /><div className={styles.dashboardContent}>
    <header className={styles.header}><div><h1>{greeting(new Date().getHours())}, {user.name.split(" ")[0]}</h1><p>Here&apos;s a quick overview of your freelance workspace.</p></div><div className={styles.headerControls}>{accessToken && <NotificationBell accessToken={accessToken} messagesHref="/dashboard/freelancer/messages" />}<Link href="/dashboard/freelancer/settings" aria-label="Profile settings"><Avatar className={styles.accountAvatar}><AvatarFallback>{initials(user.name)}</AvatarFallback></Avatar></Link></div></header>
    <div className={styles.verification}><ProfileVerificationCard status={verificationStatus} isOnboarded={user.isOnboarded} settingsHref="/dashboard/freelancer/settings" /></div>
    <section className={styles.overview} aria-label="Overview">
      <Metric tone="blue" icon={BriefcaseBusiness} label="Active work" value={activeWork.length} detail={activeWork.length === 1 ? "active assignment" : "active assignments"} />
      <Metric tone={verificationStatus === "approved" && user.isOnboarded ? "green" : verificationStatus === "rejected" ? "red" : "amber"} icon={verificationStatus === "approved" && user.isOnboarded ? ShieldCheck : verificationStatus === "rejected" ? ShieldAlert : Clock3} label="Profile" value={!user.isOnboarded ? "Incomplete" : verificationStatus === "approved" ? "Verified" : verificationStatus === "rejected" ? "Needs attention" : verificationStatus === "pending" ? "Under review" : "Unavailable"} detail="Verification status" />
      <Metric tone="purple" icon={Users} label="Connections" value={activeConnections.length} detail={incoming.length ? `${incoming.length} request${incoming.length === 1 ? "" : "s"} waiting` : "active client relationships"} />
      <Metric tone="orange" icon={Star} label="Reviews" value={hasReviews ? reviews.ratingAvg.toFixed(1) : "No reviews yet"} detail={hasReviews ? `${reviews.ratingCount} client review${reviews.ratingCount === 1 ? "" : "s"}` : "Reviews follow completed work"} />
    </section>
    <div className={styles.lowerGrid}>
    <section className={styles.section}><SectionHeading title="Recent conversations" href="/dashboard/freelancer/messages" action="Open messages" />
      {conversations.length ? <ul className={styles.list}>{conversations.slice(0, 4).map((conversation) => { const other = conversation.connection.requester.id === user.id ? conversation.connection.receiver : conversation.connection.requester; return <li key={conversation.id}><Link className={styles.row} href={`/dashboard/freelancer/messages/${conversation.id}`}><Avatar className={styles.avatar}><AvatarFallback>{initials(other.name)}</AvatarFallback></Avatar><span className={styles.rowText}><strong>{other.name}</strong><small>{conversation.messages[0]?.body ?? "No messages yet"}</small></span><ArrowRight size={17} aria-hidden="true" /></Link></li>; })}</ul> : <Empty icon={MessageSquare} text="No conversations yet. Connect with a company to begin." href="/companies" action="Find companies" />}
    </section>
    <section className={`${styles.section} ${styles.summary}`}><SectionHeading title="Workspace summary" /><SummaryRow icon={ClipboardList} label="Active assignments" value={activeWork.length} /><SummaryRow icon={WalletCards} label="Verified earnings" value={financial ? money(financial.summary.verifiedAmount, currency) : "Unavailable"} /><SummaryRow icon={Star} label="Average review rating" value={hasReviews ? reviews.ratingAvg.toFixed(1) : "No reviews yet"} /><SummaryRow icon={CheckCircle2} label="Profile strength" value={`${user.profileCompleteness}%`} /></section>
    </div>
    <div className={styles.detailGrid}>
      <section className={`${styles.detailPanel} ${styles.workPanel}`}>
        <div className={styles.workContent}><h2>Current work</h2><p className={styles.detailDescription}>Assignments from your current conversations.</p>
          {activeWork.length ? <ul className={styles.workList}>{activeWork.slice(0, 3).map((assignment) => <li key={assignment.id}><ClipboardList size={18} /><span><strong>{assignment.title}</strong><small>{assignment.status.replaceAll("_", " ")}</small></span></li>)}</ul> : <div className={styles.workEmpty}><CheckCircle2 size={19} /><span>No active work yet.</span></div>}
          <Link className={styles.detailButton} href="/dashboard/freelancer/messages">Open messages <ArrowRight size={15} /></Link>
        </div>
        <svg className={styles.documentArt} viewBox="0 0 108 112" fill="none" aria-hidden="true"><rect x="33" y="12" width="59" height="75" rx="8" transform="rotate(-8 33 12)" fill="#ccdefe"/><path d="M22 32a7 7 0 0 1 6-8l43-6 19 14 8 53a7 7 0 0 1-6 8l-55 8a7 7 0 0 1-8-6L22 32Z" fill="#e0ebff"/><path d="m71 18 3 19 16-5" fill="#b6d1ff"/><path d="m39 53 20-3M41 65l35-5M43 77l29-4" stroke="#b3cefa" strokeWidth="4" strokeLinecap="round"/></svg>
      </section>
      <section className={`${styles.detailPanel} ${styles.strengthPanel}`}><div className={styles.strengthHeader}><div><h2>Profile strength</h2><p className={styles.detailDescription}>Complete your profile to help clients evaluate your work.</p></div><strong>{user.profileCompleteness}%</strong></div><Progress value={user.profileCompleteness} className={styles.detailProgress} />{user.profileCompleteness < 100 && <Link className={styles.continueSetup} href="/onboarding">Continue setup <ArrowRight size={14} /></Link>}</section>
    </div>
    <section className={styles.workspacePanel}><h2>Workspace</h2><p className={styles.detailDescription}>Quick access to the tools you use most.</p><div className={styles.workspaceGrid}>{ACTIONS.map(([title, description, href, Icon]) => <div key={href} className={styles.workspaceItem}><span className={styles.workspaceIcon}><Icon size={19} /></span><div><h3>{title}</h3><p>{description}</p><Link className={styles.detailButton} href={href}>Open <ArrowRight size={15} /></Link></div></div>)}</div></section>
  </div></main>;
}
function Metric({ label, value, detail, icon: Icon, tone }: { label: string; value: string | number; detail: string; icon: typeof ClipboardList; tone: "blue" | "green" | "purple" | "orange" | "amber" | "red" }) { return <div className={`${styles.metric} ${styles[tone]}`}><span className={styles.metricIcon}><Icon size={26} /></span><div><p>{label}</p><strong>{value}</strong><small>{detail}</small></div></div>; }
function SummaryRow({ icon: Icon, label, value }: { icon: typeof ClipboardList; label: string; value: string | number }) { return <div className={styles.summaryRow}><span className={styles.summaryIcon}><Icon size={19} /></span><span>{label}</span><strong>{value}</strong></div>; }
function SectionHeading({ title, href, action }: { title: string; href?: string; action?: string }) { return <div className={styles.sectionHeading}><h2>{title}</h2>{href && <Link href={href}>{action} <ArrowRight size={14} /></Link>}</div>; }
function Empty({ icon: Icon, text, href, action }: { icon: typeof ClipboardList; text: string; href: string; action: string }) { return <div className={styles.empty}><Icon size={19} /><span>{text} <Link href={href}>{action} <ArrowRight size={14} /></Link></span></div>; }
