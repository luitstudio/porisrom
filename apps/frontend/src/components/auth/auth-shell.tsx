"use client";

import * as React from "react";
import { X } from "lucide-react";

import { BrandLogo } from "@/components/common/brand-logo";

type AuthShellProps = {
  title: string;
  description?: React.ReactNode;
  /** Shows the close button and enables Escape. Omit where leaving is not a valid way out. */
  closable?: boolean;
  leading?: React.ReactNode;
  children: React.ReactNode;
};

/**
 * Compact authentication surface: a centred dialog card on larger screens, the full screen on phones. It is the only
 * content of its page, so focus cannot leave it for anything behind.
 */
export function AuthShell({ title, description, closable = true, leading, children }: AuthShellProps) {
  const titleId = React.useId();

  React.useEffect(() => {
    if (!closable) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // The destination may be another host, which only a document load can reach.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/auth/exit");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closable]);

  return (
    <main className="flex min-h-dvh w-full flex-col bg-card sm:items-center sm:justify-center sm:bg-secondary sm:px-6 sm:py-10">
      <section
        role={closable ? "dialog" : undefined}
        aria-modal={closable || undefined}
        aria-labelledby={titleId}
        className="flex w-full flex-1 flex-col bg-card text-card-foreground sm:max-w-[440px] sm:flex-none sm:rounded-2xl sm:border sm:border-border sm:shadow-[0_16px_48px_-24px_rgba(23,25,35,0.28)]"
      >
        <header className="relative flex h-16 shrink-0 items-center justify-center border-b border-border px-16">
          {leading}
          <BrandLogo priority className="h-6" />
          {closable && (
            <a
              href="/auth/exit"
              aria-label="Close and return to the homepage"
              className="absolute right-3 flex size-11 items-center justify-center rounded-full text-foreground/70 outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <X className="size-5" aria-hidden="true" />
            </a>
          )}
        </header>
        <div className="flex flex-col px-6 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8">
          <h1 id={titleId} className="text-2xl leading-tight font-semibold tracking-tight text-balance text-foreground">{title}</h1>
          {description && <div className="mt-2 text-sm leading-6 text-muted-foreground">{description}</div>}
          <div className="mt-6">{children}</div>
        </div>
      </section>
    </main>
  );
}
