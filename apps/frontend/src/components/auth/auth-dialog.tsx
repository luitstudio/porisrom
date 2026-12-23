"use client";

import * as React from "react";
import { signIn } from "next-auth/react";
import { ArrowLeft, Loader2 } from "lucide-react";

import { loginAction, signupAction, type AuthActionResult } from "@/app/auth/actions";
import { AuthShell } from "@/components/auth/auth-shell";
import { GoogleIcon } from "@/components/auth/google-icon";
import { PasswordField } from "@/components/auth/password-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { loginPath } from "@/lib/return-path";
import { useHydrated } from "@/lib/use-hydrated";

type Step = "email" | "login" | "signup";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL = "h-12 rounded-xl px-4 text-base md:text-base";
const TEXT_ACTION = "rounded font-medium text-foreground underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

/**
 * One entry point for logging in and signing up. Nothing is sent after the email step, so the screen never reveals
 * whether an address is registered: the visitor says whether they have an account.
 */
export function AuthDialog({ intent, from, initialError }: { intent: "login" | "signup"; from: string | null; initialError: string | null }) {
  const [step, setStep] = React.useState<Step>("email");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [pending, setPending] = React.useState<"google" | "form" | null>(null);
  const [error, setError] = React.useState<string | null>(initialError);
  const fieldRef = React.useRef<HTMLInputElement>(null);
  const errorId = React.useId();
  const hydrated = useHydrated();

  // Returning with the browser's back button can restore this page mid-navigation.
  React.useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setPending(null); };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // Move focus with the content when the step changes, but do not open the keyboard on first load.
  const previousStep = React.useRef(step);
  React.useEffect(() => {
    if (previousStep.current !== step) fieldRef.current?.focus();
    previousStep.current = step;
  }, [step]);

  function goTo(next: Step) {
    setStep(next);
    setPassword("");
    setError(null);
  }

  function fail(message: string) {
    setPending(null);
    setError(message);
    fieldRef.current?.focus();
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (step === "email") {
      const entered = fieldRef.current?.value.trim() ?? "";
      if (!EMAIL.test(entered)) return fail("Enter a valid email address.");
      setEmail(entered);
      return goTo(intent);
    }
    if (step === "login" && !password) return fail("Enter your password.");
    if (step === "signup" && password.length < 8) return fail("Use at least 8 characters.");

    setPending("form");
    setError(null);
    let result: AuthActionResult;
    try {
      result = step === "login" ? await loginAction({ email, password, from }) : await signupAction({ email, password });
    } catch {
      return fail("Something went wrong. Check your connection and try again.");
    }
    if ("error" in result) return fail(result.error);
    window.location.assign(result.redirectTo);
  }

  async function handleGoogle() {
    if (pending) return;
    setPending("google");
    setError(null);
    try {
      // Back through the login route: the server then sends new accounts to onboarding and others to `from`.
      await signIn("google", { redirectTo: loginPath(from) });
    } catch {
      setPending(null);
      setError("We couldn’t reach Google sign-in. Check your connection and try again.");
    }
  }

  const errorMessage = error && (
    <p id={errorId} role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm leading-5 text-destructive">{error}</p>
  );

  if (step === "email") {
    return (
      <AuthShell title="Log in or sign up">
        <form onSubmit={handleSubmit} noValidate className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="email">Email address</Label>
            <Input
              ref={fieldRef} id="email" name="email" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
              // Uncontrolled: whatever was typed or autofilled before React took over is kept.
              defaultValue={email} onChange={() => setError(null)} disabled={pending !== null}
              aria-invalid={error === "Enter a valid email address." || undefined} aria-describedby={error ? errorId : undefined} className={CONTROL}
            />
          </div>
          {errorMessage}
          <Button type="submit" disabled={!hydrated || pending !== null} className={`h-12 w-full rounded-xl text-base ${hydrated ? "" : "disabled:opacity-100"}`}>Continue</Button>
        </form>

        <div className="my-5 flex items-center gap-4 text-xs text-muted-foreground" role="separator">
          <span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" />
        </div>

        <Button type="button" variant="outline" onClick={handleGoogle} disabled={pending !== null} aria-busy={pending === "google"} className="relative h-12 w-full rounded-xl bg-card text-base">
          <span className="absolute left-4 flex size-5 items-center justify-center">
            {pending === "google" ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <GoogleIcon className="size-5" />}
          </span>
          Continue with Google
        </Button>

        <p className="mt-6 text-xs leading-5 text-muted-foreground">
          New accounts review the <a href="/terms" className="underline underline-offset-2 hover:text-foreground">Terms</a> and{" "}
          <a href="/terms#privacy-data-protection" className="underline underline-offset-2 hover:text-foreground">Privacy Policy</a> before activation.
        </p>
      </AuthShell>
    );
  }

  const isLogin = step === "login";
  return (
    <AuthShell
      title={isLogin ? "Enter your password" : "Create your account"}
      description={<span className="break-all">{email}</span>}
      leading={
        <button type="button" onClick={() => goTo("email")} disabled={pending !== null} aria-label="Back to email address"
          className="absolute left-3 flex size-11 items-center justify-center rounded-full text-foreground/70 outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          <ArrowLeft className="size-5" aria-hidden="true" />
        </button>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="grid gap-4" aria-busy={pending !== null}>
        {/* Lets password managers pair the password with the address entered on the previous step. */}
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        <PasswordField
          key={step} ref={fieldRef} label={isLogin ? "Password" : "Choose a password"} hint={isLogin ? undefined : "At least 8 characters."}
          autoComplete={isLogin ? "current-password" : "new-password"} value={password} onChange={event => { setPassword(event.target.value); setError(null); }}
          disabled={pending !== null} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : isLogin ? undefined : "password-hint"}
        />
        {errorMessage}
        <Button type="submit" disabled={!hydrated || pending !== null} className={`h-12 w-full rounded-xl text-base ${hydrated ? "" : "disabled:opacity-100"}`}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {isLogin ? (pending ? "Logging in…" : "Log in") : pending ? "Creating account…" : "Create account"}
        </Button>
      </form>

      <div className="mt-6 grid gap-3 text-sm text-muted-foreground">
        {isLogin && <p><a href="/auth/forgot-password" className={TEXT_ACTION}>Forgot password?</a></p>}
        <p>
          {isLogin ? "New to Porisrom?" : "Already have an account?"}{" "}
          <button type="button" onClick={() => goTo(isLogin ? "signup" : "login")} disabled={pending !== null} className={TEXT_ACTION}>
            {isLogin ? "Create an account" : "Log in"}
          </button>
        </p>
      </div>
    </AuthShell>
  );
}
