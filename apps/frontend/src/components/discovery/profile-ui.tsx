import { BadgeCheck, Star } from "lucide-react";

import { cn } from "@/lib/utils";

/** Shown only for profiles that carry Porisrom's existing verification badge. */
export function VerifiedBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
      <BadgeCheck className="size-3.5 text-primary" aria-hidden="true" />
      Verified
    </span>
  );
}

export function Rating({ average, count, className }: { average: number; count: number; className?: string }) {
  if (count === 0) return <span className={cn("text-sm text-muted-foreground", className)}>No reviews yet</span>;
  return (
    <span className={cn("inline-flex items-center gap-1 text-sm text-foreground", className)}>
      <Star className="size-4 fill-current" aria-hidden="true" />
      <span className="font-semibold tabular-nums"><span className="sr-only">Rated </span>{average.toFixed(1)}<span className="sr-only"> out of 5</span></span>
      <span className="text-muted-foreground">({count} review{count === 1 ? "" : "s"})</span>
    </span>
  );
}

export function Tag({ children }: { children: React.ReactNode }) {
  return <span className="max-w-full rounded-full border border-border px-3 py-1 text-xs leading-5 break-words text-foreground">{children}</span>;
}

export function initialsFor(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase() || "P";
}

/** Catalogue and custom entries as one list, without repeating a custom entry that matches a catalogue one. */
export function mergeNames(catalogue: string[], custom: string[] = []) {
  const seen = new Set<string>();
  return [...catalogue, ...custom].filter(name => {
    const key = name.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
