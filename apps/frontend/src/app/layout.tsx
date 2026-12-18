import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import "./globals.css";

import { SessionProvider } from "@/components/providers/session-provider";

export const metadata: Metadata = {
  title: "Porisrom — Your freelance career, fully in your hand",
  description:
    "Porisrom connects freelancers with matched gigs, organised workspaces, and on-time payments.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} h-full antialiased`}
    >
      <body className={`${GeistSans.className} min-h-full flex flex-col bg-background text-foreground font-sans`}>
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
