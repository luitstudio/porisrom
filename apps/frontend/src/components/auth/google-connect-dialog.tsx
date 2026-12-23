"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";

import { connectGoogleAction, type AuthActionResult } from "@/app/auth/actions";
import { AuthShell } from "@/components/auth/auth-shell";
import { GoogleIcon } from "@/components/auth/google-icon";
import { PasswordField } from "@/components/auth/password-field";
import { Button } from "@/components/ui/button";
import { loginPath } from "@/lib/return-path";
import { useHydrated } from "@/lib/use-hydrated";

const TEXT_ACTION = "rounded font-medium text-foreground underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50";

/** Google verified an email that already has a password account: confirm that password once to connect the two. */
export function GoogleConnectDialog({ email, from }: { email: string; from: string | null }) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const fieldRef = React.useRef<HTMLInputElement>(null);
  const errorId = React.useId();
  const hydrated = useHydrated();

  function fail(message: string) {
    setPending(false);
    setError(message);
    fieldRef.current?.focus();
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    const password = fieldRef.current?.value ?? "";
    if (!password) return fail("Enter your password.");
    setPending(true);
    setError(null);
    let result: AuthActionResult;
    try {
      result = await connectGoogleAction({ password, from });
    } catch {
      return fail("Something went wrong. Check your connection and try again.");
    }
    if ("error" in result) return fail(result.error);
    window.location.assign(result.redirectTo);
  }

  return (
    <AuthShell
      title="Connect your Google account"
      description="You already have a Porisrom account with this email. Enter its password once, and next time Google will log you straight in."
    >
      <div className="mb-5 flex items-center gap-3 rounded-xl border border-border px-4 py-3">
        <GoogleIcon className="size-5 shrink-0" />
        <span className="min-w-0 text-sm font-medium break-all text-foreground"><span className="sr-only">Google account: </span>{email}</span>
      </div>
      <form onSubmit={handleSubmit} noValidate className="grid gap-4" aria-busy={pending}>
        {/* Lets password managers offer the right saved password. */}
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        <PasswordField
          ref={fieldRef} label="Porisrom password" autoComplete="current-password" onChange={() => setError(null)} disabled={pending}
          aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
        />
        {error && <p id={errorId} role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm leading-5 text-destructive">{error}</p>}
        <Button type="submit" disabled={!hydrated || pending} className={`h-12 w-full rounded-xl text-base ${hydrated ? "" : "disabled:opacity-100"}`}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {pending ? "Connecting…" : "Connect and log in"}
        </Button>
      </form>
      <div className="mt-6 grid gap-3 text-sm text-muted-foreground">
        <p><a href="/auth/forgot-password" className={TEXT_ACTION}>Forgot password?</a></p>
        <p>Not you? <a href={loginPath(from)} className={TEXT_ACTION}>Use a different account</a></p>
      </div>
    </AuthShell>
  );
}
