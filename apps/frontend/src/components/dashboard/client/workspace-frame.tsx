"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CreditCard, LayoutDashboard, Menu, MessageSquare, Rocket, Search, UserRound } from "lucide-react";
import { BrandLogo } from "@/components/common/brand-logo";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { ClientMobileTabBar } from "@/components/dashboard/client/mobile-tab-bar";
import { NotificationBell } from "@/components/notifications/notification-bell";
import homeStyles from "@/app/dashboard/client/client-home.module.css";
import styles from "@/app/dashboard/client/client-sidebar.module.css";

const links = [
  { label: "Dashboard", href: "/dashboard/client", icon: LayoutDashboard },
  { label: "Find Freelancers", href: "/freelancers", icon: Search },
  { label: "Messages", href: "/dashboard/client/messages", icon: MessageSquare },
  { label: "Payments", href: "/dashboard/client/payments", icon: CreditCard },
];

export function WorkspaceFrame({ children, accessToken, name, clientType }: { children: React.ReactNode; accessToken: string; name: string; clientType: "company" | "individual" | null }) {
  const pathname = usePathname();
  const mobileMenu = React.useRef<HTMLDetailsElement>(null);
  // The role-based /dashboard redirect can render this layout before the
  // browser URL updates to /dashboard/client after sign-in.
  const home = pathname === "/dashboard" || pathname === "/dashboard/client";
  const messages = pathname.startsWith("/dashboard/client/messages");
  const conversation = pathname.startsWith("/dashboard/client/messages/");
  const lightWorkspace = home || messages || pathname.startsWith("/dashboard/client/payments") || pathname.startsWith("/dashboard/client/settings");
  function active(label: string, href: string) {
    return label === "Dashboard" ? home : label === "Messages" ? messages : label === "Payments" && pathname.startsWith(href);
  }
  function renderLinks() {
    return <>{links.map(({ label, href, icon: Icon }) => <Link key={label} href={href} onClick={() => { if (mobileMenu.current) mobileMenu.current.open = false; }} aria-current={active(label, href) ? "page" : undefined} className={`${styles.navLink} ${active(label, href) ? styles.navActive : ""}`}><Icon size={19} aria-hidden="true"/><span>{label}</span></Link>)}<div className={styles.divider}/><p className={styles.sectionLabel}>Profile</p><Link href="/dashboard/client/settings" onClick={() => { if (mobileMenu.current) mobileMenu.current.open = false; }} aria-current={pathname.startsWith("/dashboard/client/settings") ? "page" : undefined} className={`${styles.navLink} ${pathname.startsWith("/dashboard/client/settings") ? styles.navActive : ""}`}><UserRound size={19} aria-hidden="true"/><span>Profile Settings</span></Link></>;
  }
  return <div className={`${lightWorkspace ? homeStyles.homeShell : "dark dashboard-theme client-theme bg-background"} ${styles.workspace}`}>
    <aside className={styles.sidebar} aria-label="Client workspace sidebar"><div className={styles.sidebarInner}><Link href="/" aria-label="Porisrom home" className={styles.sidebarBrand}><BrandLogo priority className="h-7 max-w-40" /></Link><nav aria-label="Client workspace" className={styles.sidebarNav}><p className={styles.workspaceLabel}>CLIENT WORKSPACE</p>{renderLinks()}</nav><div className={styles.accountCard}><Rocket size={24} aria-hidden="true"/><div><strong>Client Account</strong><p>{clientType === "company" ? "Manage your company profile and work." : clientType === "individual" ? "Manage your personal profile and work." : "Manage your profile and work."}</p></div></div></div></aside>
    <div className={styles.contentShell}><header className={styles.topbar}><div className={styles.topbarInner}><Link href="/" aria-label="Porisrom home" className={styles.mobileBrand}><BrandLogo priority className="h-6 max-w-36" /></Link><div className={styles.headerRight}><NotificationBell accessToken={accessToken} messagesHref="/dashboard/client/messages"/><span className={styles.role}>Client</span><details className={styles.profileMenu}><summary aria-label="Account menu" className={styles.avatar}>{name.trim().charAt(0).toUpperCase() || "C"}</summary><div className={styles.menuPanel}><Link href="/dashboard/client/settings">Profile settings</Link><Link href="/safety">Safety &amp; support</Link><SignOutButton/></div></details><details ref={mobileMenu} className={styles.mobileMenu} onKeyDown={event => { if (event.key === "Escape" && mobileMenu.current?.open) { mobileMenu.current.open = false; mobileMenu.current.querySelector("summary")?.focus(); } }}><summary aria-label="Open workspace navigation"><Menu size={22}/></summary><nav aria-label="More client navigation" className={styles.mobileMenuPanel}><p className={styles.workspaceLabel}>CLIENT WORKSPACE</p>{renderLinks()}</nav></details></div></div></header>
      <div className={lightWorkspace ? homeStyles.homeContainer : "mx-auto box-border w-full min-w-0 max-w-6xl overflow-x-clip px-3 py-5 pb-24 [overflow-wrap:anywhere] min-[375px]:px-4 sm:px-6 sm:py-8 sm:pb-8 lg:px-8"}>{children}</div>
    </div>
    {!conversation && <ClientMobileTabBar/>}
  </div>;
}
