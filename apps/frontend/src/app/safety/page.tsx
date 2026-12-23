import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { backendFetch } from "@/lib/backend-api";
import { ReasonField, SafetyForm } from "@/components/safety/safety-controls";
import { ArrowLeft, Ban, CheckCircle2, Headphones, History, Info, Shield } from "lucide-react";
import FreelancerDashboardLayout from "@/app/dashboard/freelancer/layout";
import { NotificationBell } from "@/components/notifications/notification-bell";
import styles from "./freelancer-safety.module.css";

export default async function SafetyPage() {
  const session = await auth();
  if (!session?.accessToken || session.error) redirect("/auth/login?from=/safety");
  const [blocks, cases] = await Promise.all([
    backendFetch<{ id: string; blockedUser: { name: string } }[]>("/safety/blocks", { accessToken: session.accessToken }),
    backendFetch<{ id: string; kind: string; status: string; reason: string; decisionReason: string | null; events: { id: string; action: string; note: string | null }[] }[]>("/safety/cases", { accessToken: session.accessToken }),
  ]);
  if (session.user.role === "freelancer") return <FreelancerDashboardLayout><main className={styles.page}>
    <div className={styles.top}><div><Link className={styles.back} href="/dashboard/freelancer"><ArrowLeft size={17} /> Back to dashboard</Link><div className={styles.title}><span><Shield size={27} /></span><h1>Safety &amp; support</h1></div><p className={styles.subtitle}>Get help, report an issue, or manage account safety.</p></div><div className={styles.controls}><NotificationBell accessToken={session.accessToken} messagesHref="/dashboard/freelancer/messages" /><Link href="/dashboard/freelancer/settings" aria-label="Profile settings" className={styles.account}>{session.user.name?.trim().charAt(0).toUpperCase() || "U"}</Link></div></div>
    <section className={styles.security}><div className={styles.sectionTitle}><span className={styles.purpleIcon}><Info size={23}/></span><div><h2>Keep your account secure</h2><p>Support is private. Do not submit passwords, tokens, banking credentials, or identity documents.<br />Credential recovery and appeals require an approved identity-check process; a support case does not restore account access.</p></div></div><svg className={styles.shieldArt} viewBox="0 0 135 125" fill="none" aria-hidden="true"><defs><linearGradient id="safety-shield" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#c2aaff"/><stop offset="1" stopColor="#6034ed"/></linearGradient></defs><path d="M65 8 104 23v30c0 27-14 44-39 56C40 97 26 80 26 53V23L65 8Z" fill="url(#safety-shield)" stroke="#fff" strokeWidth="5"/><rect x="49" y="48" width="32" height="29" rx="6" fill="#fff"/><path d="M55 48v-7a10 10 0 0 1 20 0v7" stroke="#fff" strokeWidth="4"/><circle cx="65" cy="60" r="3" fill="#8d6ff0"/><path d="M111 18l4-9m5 16 8-6m-4 15 8-1" stroke="#a783fb" strokeWidth="4" strokeLinecap="round"/></svg></section>
    <section className={styles.support}><div className={styles.sectionTitle}><span className={styles.purpleIcon}><Headphones size={23}/></span><h2>Submit a support case</h2></div><div className={styles.supportForm}><SafetyForm operation="support" label="Submit support case"><label>Category<select name="category">{["account", "technical", "payment", "privacy", "other"].map((v) => <option key={v}>{v}</option>)}</select></label><ReasonField placeholder="Describe your issue or request..." /></SafetyForm></div></section>
    <div className={styles.lower}><section className={styles.blocks}><div className={styles.sectionTitle}><span className={styles.greenIcon}><Ban size={25}/></span><div><h2>Your blocks</h2><p>Manage users you&apos;ve blocked.</p></div></div>{blocks.length === 0 ? <p className={styles.noBlocks}><CheckCircle2 size={18}/> No active blocks.</p> : <div className={styles.blockList}>{blocks.map((b) => <div key={b.id}><p>{b.blockedUser.name}</p><SafetyForm operation="unblock" id={b.id} label="Unblock user" /></div>)}</div>}</section>
    <section className={styles.history}><div className={styles.sectionTitle}><span className={styles.orangeIcon}><History size={25}/></span><div><h2>Support and shared cancellation history</h2><p>Track your support cases and shared cancellations.</p></div></div><p className={styles.privacy}><Info size={18}/> <span>User reports are excluded from participant case lists to protect reporter privacy.</span></p><div className={styles.cases}>{cases.map((c) => <article key={c.id}><h3>{c.kind} — {c.status}</h3><p>{c.reason}</p>{c.decisionReason && <p>Administrative response: {c.decisionReason}</p>}<ul>{c.events.map((e) => <li key={e.id}>{e.action}{e.note && `: ${e.note}`}</li>)}</ul></article>)}</div></section></div>
  </main></FreelancerDashboardLayout>;
  return <main className="mx-auto max-w-3xl space-y-6 p-6"><Link href="/dashboard">Back to dashboard</Link>
    <h1 className="text-2xl font-semibold">Safety & support</h1>
    <p>Support is private. Do not submit passwords, tokens, banking credentials, or identity documents. Credential recovery and appeals require an approved identity-check process; a support case does not restore account access.</p>
    <SafetyForm operation="support" label="Submit support case"><label>Category<select name="category" className="mx-2 rounded border p-2">{["account", "technical", "payment", "privacy", "other"].map((v) => <option key={v}>{v}</option>)}</select></label><ReasonField /></SafetyForm>
    <h2 className="text-xl">Your blocks</h2>{blocks.length === 0 && <p>No active blocks.</p>}
    {blocks.map((b) => <section key={b.id}><p>{b.blockedUser.name}</p><SafetyForm operation="unblock" id={b.id} label="Unblock user" /></section>)}
    <h2 className="text-xl">Support and shared cancellation history</h2>
    {cases.map((c) => <article key={c.id} className="space-y-2 rounded border p-4"><h3>{c.kind} — {c.status}</h3><p>{c.reason}</p>{c.decisionReason && <p>Administrative response: {c.decisionReason}</p>}<ul>{c.events.map((e) => <li key={e.id}>{e.action}{e.note && `: ${e.note}`}</li>)}</ul></article>)}
    <p className="text-sm">User reports are excluded from participant case lists to protect reporter privacy.</p>
  </main>;
}
