import type { Metadata } from "next";

import { AuthDialog } from "@/components/auth/auth-dialog";
import { authErrorMessage } from "@/lib/auth-errors";
import { safeReturnPath } from "@/lib/return-path";

export const metadata: Metadata = {
  title: "Log in or sign up — Porisrom",
};

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { from, error } = await searchParams;
  return <AuthDialog intent="signup" from={safeReturnPath(from)} initialError={authErrorMessage(error)} />;
}
