import { SignOutForm } from "@/components/dashboard/sign-out-form";

export function SignOutButton() {
  return (
    <SignOutForm>
      <button
        type="submit"
        className="inline-flex min-h-10 items-center rounded-[var(--radius-control)] px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Sign out
      </button>
    </SignOutForm>
  );
}
