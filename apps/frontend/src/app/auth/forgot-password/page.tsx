import type { Metadata } from "next";

import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";

const SUPPORT_EMAIL = "support@porisrom.com";

export const metadata: Metadata = {
  title: "Account recovery — Porisrom",
};

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      title="Recover your account"
      description="Our support team resets passwords after identity verification. Until then, support will not confirm whether an account exists."
    >
      <Button render={<a href={`mailto:${SUPPORT_EMAIL}?subject=Account%20recovery`} />} nativeButton={false} className="h-12 w-full rounded-xl text-base">
        Email support
      </Button>
      <p className="mt-6 text-sm text-muted-foreground">
        Remembered it?{" "}
        <a href="/auth/login" className="rounded font-medium text-foreground underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50">Log in</a>
      </p>
    </AuthShell>
  );
}
