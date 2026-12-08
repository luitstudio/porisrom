"use client";

import { useFormStatus } from "react-dom";
import { CheckCircle2, Link2, LoaderCircle } from "lucide-react";
import { startGoogleLinkAction } from "@/app/dashboard/google-link-actions";
import { Button } from "@/components/ui/button";
import styles from "./google-link-settings-card.module.css";

const errors: Record<string, string> = {
  identity_in_use: "That Google account is linked to another account.",
  email_mismatch: "Use the Google account that matches this account.",
  inactive: "This account is not active.",
  invalid_identity: "Google could not verify that sign-in.",
  session_changed: "Your session changed. Sign in again before linking Google.",
  expired_or_invalid: "The Google-link request expired. Start again from Settings.",
  unavailable: "Google linking is unavailable. Please try again.",
};

function LinkButton() {
  const { pending } = useFormStatus();
  return <Button type="submit" variant="outline" disabled={pending} aria-busy={pending} className={styles.button}>{pending ? <LoaderCircle className={styles.spinner} size={14}/> : <Link2 size={14}/>} {pending ? "Linking..." : "Link Google"}</Button>;
}
export function GoogleLinkSettingsCard({ result }: { result?: string }) {
  const linked = result === "linked";
  const error = result ? errors[result] : null;
  return <section className={styles.card} aria-label="Google sign-in"><div className={styles.main}><span className={styles.googleIcon}><GoogleIcon /></span><div className={styles.copy}><h2>Google sign-in</h2><p>Link your Google account to sign in faster.</p>{error && <p role="alert" className={styles.error}>{error}</p>}</div></div>{linked ? <p role="status" className={styles.linked}><CheckCircle2 size={16}/> Google account linked</p> : <form action={startGoogleLinkAction} className={styles.action}><LinkButton /></form>}</section>;
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.28 1.5-1.13 2.77-2.41 3.62v3.01h3.86c2.26-2.09 3.58-5.17 3.58-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.92-2.91l-3.86-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.1C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.27a7.2 7.2 0 0 1 0-4.54v-3.1H1.27a11.98 11.98 0 0 0 0 10.74l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.94 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.27 6.63l4 3.1C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}
