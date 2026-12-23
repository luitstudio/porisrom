"use client";

import * as React from "react";
import { signOut } from "next-auth/react";

/**
 * Signs out, then loads the public homepage as a full document. The document load discards the client session,
 * the router cache and any open sockets, and /auth/exit lets the server pick the public host of this environment.
 */
export function SignOutForm({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      // The route handler revokes the backend session first and answers without a url when it could not.
      const result = await signOut({ redirect: false, redirectTo: "/" });
      if (!result?.url) throw new Error("Session revocation was not confirmed");
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full document load is the point
      window.location.assign("/auth/exit");
    } catch {
      setPending(false);
      setError("We couldn’t sign you out. You’re still signed in — please try again.");
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-busy={pending}>
      {children}
      {error && <p role="alert" className="px-2.5 py-2 text-xs leading-5 text-destructive">{error}</p>}
    </form>
  );
}
