import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, BriefcaseBusiness, CheckCircle2, Circle, Clock3, CreditCard, Layers3, MessageSquare, Search, ShieldAlert, ShieldCheck, UsersRound, WalletCards } from "lucide-react";
import { listConnectionsAction } from "@/app/connections/actions";
import { listConversationsAction } from "@/app/messages/actions";
import { getFinancialHistoryAction } from "@/app/work-assignments/actions";
import { auth } from "@/auth";
import { backendFetch } from "@/lib/backend-api";
import { getCurrentUser } from "@/lib/current-user";
import { getProfileVerification } from "@/lib/profile-verification";
import { VerificationFocusRefresh } from "@/components/dashboard/verification-focus-refresh";
import styles from "./client-home.module.css";

type Profile = { clientType?: "company" | "individual" | null; companyName?: string; contactPerson?: string | null; businessCategory?: string | null; hiringPurpose?: string | null; address?: string | null; state?: string | null; district?: string | null; categories?: { category: { id: string } }[]; user?: { name?: string; phone?: string | null } };
const money = (amount: number, currency = "INR") => new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
const actions = [
  { title: "Find freelancers", description: "Search, filter and discover talent for your needs.", href: "/freelancers", icon: Search },
  { title: "Build connections", description: "Send and manage connection requests.", href: "/dashboard/client/messages", icon: UsersRound },
  { title: "Assign work", description: "Create work assignments within a conversation.", href: "/dashboard/client/messages", icon: Layers3 },
  { title: "Track payments", description: "Record and claim payments (UTR-based).", href: "/dashboard/client/payments", icon: CreditCard },
];

export default async function ClientDashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth/login");
  const session = await auth();
  const token = session?.accessToken;
  const [verification, connections, conversations, financial, profile] = await Promise.all([
    token ? getProfileVerification("client", token) : null,
    listConnectionsAction().catch(() => null), listConversationsAction().catch(() => null), getFinancialHistoryAction().catch(() => null),
    token ? backendFetch<Profile>("/companies/me", { accessToken: token }).catch(() => null) : null,
  ]);
  const company = profile?.clientType === "company";
  const displayName = company ? profile?.companyName?.trim() || user.name : profile?.clientType === "individual" ? profile.user?.name?.trim() || user.name : profile?.companyName?.trim() || user.name;
  const verifiedAmount = financial?.summary.verifiedAmount;
  const currency = financial?.history[0]?.currency ?? "INR";
  const accepted = connections?.filter(connection => connection.status === "accepted").length;
  const checklist = profile ? [
    { label: company || !profile.clientType ? "Business details added" : "Personal details added", done: Boolean((company || !profile.clientType ? profile.companyName : profile.user?.name)?.trim()) },
    { label: "Contact information added", done: Boolean(profile.user?.phone && user.email) },
    { label: company || !profile.clientType ? "Business category added" : "Hiring purpose added", done: Boolean(company ? profile.businessCategory : profile.clientType === "individual" ? profile.hiringPurpose : profile.categories?.length) },
    { label: "Profile completed", done: user.isOnboarded },
  ] : null;
  const status = !user.isOnboarded ? "incomplete" : verification ?? "unknown";
  const StatusIcon = status === "approved" ? ShieldCheck : status === "rejected" ? ShieldAlert : Clock3;
  return <main className={styles.dashboard}><VerificationFocusRefresh />
    <header className={styles.welcome}><p>CLIENT WORKSPACE</p><h1>Welcome back, {displayName}</h1><span>Find and connect with freelancers, assign work, and manage your projects.</span></header>
    <section aria-label="Profile verification status" className={`${styles.verification} ${status === "approved" ? styles.approved : status === "rejected" ? styles.rejected : ""}`}><StatusIcon aria-hidden="true" /><div><h2>{status === "approved" ? "Your profile is verified!" : status === "rejected" ? "Profile verification unsuccessful" : status === "pending" ? "Profile under review" : status === "incomplete" ? "Complete your profile" : "Profile verification status unavailable"}</h2><p>{status === "approved" ? "Your application has been approved by the Porisrom team." : status === "rejected" ? "Please review your profile and contact the team for more information." : status === "pending" ? "Your application has been submitted successfully. Our team is reviewing your profile and submitted documents." : status === "unknown" ? "Please refresh to check your profile status." : "Complete onboarding to submit your profile for review."}</p>{status === "rejected" && <Link href="/dashboard/client/settings">Update profile</Link>}{status === "incomplete" && <Link href="/onboarding">Continue onboarding</Link>}</div></section>
    <section className={styles.stats} aria-label="Workspace statistics">
      <article className={`${styles.card} ${styles.spend} ${styles.wave}`}><div className={styles.spendHeader}><WalletCards /><h2>Total spend</h2></div><p className={styles.amount}>{verifiedAmount == null ? "Unavailable" : money(verifiedAmount, currency)}</p><p className={styles.muted}>{financial ? (financial.summary.pendingAmount ? `${money(financial.summary.pendingAmount, currency)} pending` : verifiedAmount ? "Verified payments" : "No payments yet") : "Payment data could not be loaded"}</p><Link className={styles.smallButton} href="/dashboard/client/payments">View payments <ArrowRight size={17}/></Link></article>
      <Metric icon={Layers3} title="Work assignments" value={financial?.summary.totalAssignments} detail="Across all connections" />
      <Metric icon={BriefcaseBusiness} title="Active work" value={financial?.summary.activeAssignments} detail="Ongoing assignments" />
      <Metric icon={UsersRound} title="Connections" value={accepted} detail="Connected freelancers" />
    </section>
    <section className={styles.middle}><article className={`${styles.card} ${styles.find} ${styles.wave}`}><div className={styles.sectionHeading}><span className={styles.iconBox}><Search /></span><div><h2>Find freelancers</h2><p>Discover and connect with verified freelancers for your work.</p></div></div><Link href="/freelancers" className={styles.primaryButton}>Browse freelancers <ArrowRight size={18}/></Link><div className={styles.decorCircles} aria-hidden="true"><span/><span/><span/></div></article>
      <article className={`${styles.card} ${styles.conversations}`}><div className={styles.sectionHeading}><span className={styles.iconBox}><MessageSquare /></span><div><h2>Recent conversations</h2><p>Messages with your connected freelancers.</p></div></div>{conversations === null ? <p className={styles.empty}>Conversations could not be loaded. <Link href="/dashboard/client/messages">Open messages</Link></p> : conversations.length ? <ul className={styles.conversationList}>{conversations.slice(0,4).map(conversation => { const other = conversation.connection.requester.id === user.id ? conversation.connection.receiver : conversation.connection.requester; return <li key={conversation.id}><Link href={`/dashboard/client/messages/${conversation.id}`}><span className={styles.personAvatar}>{other.name.trim().charAt(0).toUpperCase()}</span><span><strong>{other.name}</strong><small>{conversation.messages[0]?.body ?? "No messages yet"}</small></span><ArrowRight size={17}/></Link></li>; })}</ul> : <div className={styles.empty}><span className={styles.iconBox}><MessageSquare /></span><strong>No conversations yet</strong><p>Connect with a freelancer to start a conversation.</p><Link href="/dashboard/client/messages" className={styles.srLink}>Open messages</Link></div>}</article></section>
    <section className={styles.bottom}><article className={`${styles.card} ${styles.strength}`}><div className={styles.strengthHeader}><h2>Profile strength</h2><strong>{user.profileCompleteness}%</strong></div><div className={styles.progress} role="progressbar" aria-label="Profile strength" aria-valuemin={0} aria-valuemax={100} aria-valuenow={user.profileCompleteness}><span style={{ width: `${user.profileCompleteness}%` }} /></div>{checklist ? <ul>{checklist.map(item => <li key={item.label}>{item.done ? <CheckCircle2 className={styles.checked} /> : <Circle />}<span>{item.label}</span></li>)}</ul> : <p className={styles.muted}>Profile details are temporarily unavailable.</p>}<Link className={styles.profileLink} href="/dashboard/client/settings">Profile settings <ArrowRight size={15}/></Link></article>
      <div className={`${styles.card} ${styles.quickActions}`}>{actions.map(({ title, description, href, icon: Icon }) => <Link key={title} href={href}><span className={styles.iconBox}><Icon /></span><h2>{title}</h2><p>{description}</p></Link>)}</div></section>
  </main>;
}
function Metric({ icon: Icon, title, value, detail }: { icon: typeof Layers3; title: string; value?: number; detail: string }) { return <article className={`${styles.card} ${styles.metric}`}><Icon className={styles.metricIcon}/><h2>{title}</h2><p className={styles.amount}>{value ?? "Unavailable"}</p><p className={styles.muted}>{value === undefined ? "Could not load data" : detail}</p></article>; }
