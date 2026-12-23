"use client";

import * as React from "react";
import { BriefcaseBusiness, Loader2, Search } from "lucide-react";

import { activateAccountAction } from "@/app/onboarding/activation-actions";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignOutForm } from "@/components/dashboard/sign-out-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { OnboardingRole } from "@/lib/onboarding-types";
import { useHydrated } from "@/lib/use-hydrated";

const ROLES = [
  { value: "freelancer", title: "Freelancer", description: "I want to find work", icon: BriefcaseBusiness },
  { value: "client", title: "Client", description: "I want to hire", icon: Search },
] as const;

/** First onboarding step for a new account: name, account type and legal consent. The account is unusable without it. */
export function AccountActivation({ name: initialName, email }: { name: string; email: string }) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const errorId = React.useId();
  const hydrated = useHydrated();

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    // Uncontrolled fields: whatever was entered or autofilled before React took over is kept.
    const form = new FormData(event.currentTarget);
    const input = {
      name: String(form.get("name") ?? ""),
      role: form.get("role") as OnboardingRole | null,
      acceptedTerms: form.has("acceptedTerms"),
    };
    setPending(true);
    setError(null);
    try {
      const result = await activateAccountAction(input);
      if ("redirectTo" in result) return window.location.assign(result.redirectTo);
      setError({ message: result.error, field: result.field });
    } catch {
      setError({ message: "Something went wrong. Check your connection and try again." });
    }
    setPending(false);
  }

  return (
    <AuthShell
      closable={false}
      title="Finish setting up your account"
      description={<>Signed in as <span className="break-all text-foreground">{email}</span></>}
    >
      <form onSubmit={handleSubmit} noValidate className="grid gap-5" aria-busy={pending}>
        <div className="grid gap-2">
          <Label htmlFor="name">Full name</Label>
          <Input id="name" name="name" autoComplete="name" maxLength={100} defaultValue={initialName} onChange={() => setError(null)} disabled={pending}
            aria-invalid={error?.field === "name" || undefined} aria-describedby={error?.field === "name" ? errorId : undefined} className="h-12 rounded-xl px-4 text-base md:text-base" />
        </div>

        <fieldset disabled={pending} className="grid gap-2" aria-describedby={error?.field === "role" ? errorId : "role-hint"}>
          <legend className="mb-2 text-sm leading-none font-medium">How will you use Porisrom?</legend>
          <div className="grid grid-cols-2 gap-3">
            {ROLES.map(({ value, title, description, icon: Icon }) => (
              <label key={value} className="flex cursor-pointer flex-col rounded-xl border border-input p-4 transition-colors hover:border-foreground/40 has-checked:border-primary has-checked:bg-accent has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
                <input type="radio" name="role" value={value} onChange={() => setError(null)} className="sr-only" />
                <Icon className="size-5 text-primary" aria-hidden="true" />
                <span className="mt-3 text-sm font-semibold text-foreground">{title}</span>
                <span className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</span>
              </label>
            ))}
          </div>
          <p id="role-hint" className="text-xs text-muted-foreground">You can’t change this later.</p>
        </fieldset>

        <label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-muted-foreground">
          <input type="checkbox" name="acceptedTerms" onChange={() => setError(null)} disabled={pending}
            aria-invalid={error?.field === "acceptedTerms" || undefined} className="mt-1 size-4 shrink-0 accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
          <span>
            I agree to the <a href="/terms" target="_blank" className="text-foreground underline underline-offset-2">Terms of Service</a> and{" "}
            <a href="/terms#privacy-data-protection" target="_blank" className="text-foreground underline underline-offset-2">Privacy Policy</a>.
          </span>
        </label>

        {error && <p id={errorId} role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm leading-5 text-destructive">{error.message}</p>}

        <Button type="submit" disabled={!hydrated || pending} className={`h-12 w-full rounded-xl text-base ${hydrated ? "" : "disabled:opacity-100"}`}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {pending ? "Saving…" : "Agree and continue"}
        </Button>
      </form>
      <div className="mt-4">
        <SignOutForm>
          <button type="submit" className="min-h-11 rounded text-sm font-medium text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">Use a different account</button>
        </SignOutForm>
      </div>
    </AuthShell>
  );
}
