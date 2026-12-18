import Link from "next/link";
import { Clock3, ShieldAlert, ShieldCheck } from "lucide-react";

export type ProfileVerificationStatus = "pending" | "approved" | "rejected";

export function ProfileVerificationCard({ status, isOnboarded, settingsHref }: { status: ProfileVerificationStatus | null; isOnboarded: boolean; settingsHref: string }) {
  if (!status) return <section className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Profile verification status is temporarily unavailable.</section>;
  if (!isOnboarded) return <section className="rounded-xl border border-border bg-card p-4 text-sm"><p className="font-semibold">Complete your profile</p><Link href="/onboarding" className="mt-1 inline-block text-primary">Continue onboarding</Link></section>;
  const approved = status === "approved";
  const rejected = status === "rejected";
  const Icon = approved ? ShieldCheck : rejected ? ShieldAlert : Clock3;
  return <section aria-label="Profile verification status" className={`rounded-xl border p-4 ${approved ? "border-emerald-500/30 bg-emerald-500/10" : rejected ? "border-red-500/30 bg-red-500/10" : "border-amber-500/30 bg-amber-500/10"}`}>
    <div className="flex items-start gap-3"><Icon className={`mt-0.5 size-5 shrink-0 ${approved ? "text-emerald-500" : rejected ? "text-red-500" : "text-amber-500"}`} /><div className="min-w-0"><h2 className="font-semibold">{approved ? "Your profile is verified!" : rejected ? "Profile verification unsuccessful" : "Profile under review"}</h2><p className="mt-1 text-sm leading-5 text-muted-foreground">{approved ? "Your application has been approved by the Porisrom team." : rejected ? "Please review your profile and contact the team for more information." : "Your application has been submitted successfully. Our team is reviewing your profile and submitted documents."}</p>{rejected && <Link href={settingsHref} className="mt-2 inline-block text-sm font-semibold text-primary">Update Profile</Link>}</div></div>
  </section>;
}
