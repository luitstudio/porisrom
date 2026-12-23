import type { Metadata } from "next";
import { cookies } from "next/headers";

import { AuthDialog } from "@/components/auth/auth-dialog";
import { GoogleConnectDialog } from "@/components/auth/google-connect-dialog";
import { authErrorMessage } from "@/lib/auth-errors";
import { challengeEmail, GOOGLE_CONNECT_COOKIE } from "@/lib/google-connect";
import { safeReturnPath } from "@/lib/return-path";

export const metadata: Metadata = {
  title: "Log in or sign up — Porisrom",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { from, error, step } = await searchParams;
  if (step === "connect-google") {
    const email = challengeEmail((await cookies()).get(GOOGLE_CONNECT_COOKIE)?.value);
    if (email) return <GoogleConnectDialog email={email} from={safeReturnPath(from)} />;
    return <AuthDialog intent="login" from={safeReturnPath(from)} initialError={authErrorMessage("google_connect_expired")} />;
  }
  return <AuthDialog intent="login" from={safeReturnPath(from)} initialError={authErrorMessage(error)} />;
}
