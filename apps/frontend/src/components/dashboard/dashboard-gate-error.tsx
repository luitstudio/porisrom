"use client";

import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";

export function DashboardGateError() {
  const router = useRouter();
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <section className="max-w-md rounded-xl border border-destructive/30 bg-card p-6 text-center shadow-sm">
        <h1 className="font-display text-xl font-semibold">We couldn&apos;t load your account</h1>
        <p className="mt-2 text-sm text-muted-foreground">Porisrom isn&apos;t responding right now. You&apos;re still signed in, so try again in a moment.</p>
        <Button className="mt-4" onClick={() => router.refresh()}>Retry</Button>
      </section>
    </main>
  );
}
