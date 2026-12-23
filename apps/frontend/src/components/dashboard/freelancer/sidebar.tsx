"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut } from "lucide-react";

import { cn } from "@/lib/utils";
import { SignOutForm } from "@/components/dashboard/sign-out-form";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Progress } from "@/components/ui/progress";
import { BrandLogo } from "@/components/common/brand-logo";
import { FREELANCER_NAV_ITEMS } from "@/components/dashboard/freelancer/nav-items";
import { NotificationBell } from "@/components/notifications/notification-bell";

type SidebarProps = {
  name: string;
  email: string;
  completionPercent: number;
  accessToken: string;
};

function initialsFor(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

export function FreelancerSidebar({ name, email, completionPercent, accessToken }: SidebarProps) {
  const pathname = usePathname();

  return (
    <aside className="hidden h-screen w-[clamp(250px,21vw,300px)] shrink-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground lg:sticky lg:top-0 lg:flex">
      <div className="flex min-h-20 items-center justify-between gap-2 px-7">
        <Link href="/" aria-label="Porisrom home" className="flex min-h-11 items-center">
          <BrandLogo priority className="h-7 max-w-40" />
        </Link>
        <NotificationBell accessToken={accessToken} messagesHref="/dashboard/freelancer/messages" />
      </div>

      <div className="px-8 pb-12 pt-5">
        <Avatar className="size-14 border border-white/10"><AvatarFallback className="bg-[#303030] text-white">{initialsFor(name)}</AvatarFallback></Avatar>
        <p className="mt-3 truncate text-[22px] font-semibold text-white">{name}</p>
        <p className="truncate text-sm text-[#a3a3a3]">{email}</p>
      </div>
      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-4">
        {FREELANCER_NAV_ITEMS.map((item) => {
          const isActive =
            item.href === "/dashboard/freelancer"
              ? pathname === item.href
              : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex min-h-12 items-center gap-4 rounded-2xl px-4 text-[17px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                isActive
                  ? "bg-[#f5f5f5] text-[#111]"
                  : "text-[#f5f5f5] hover:bg-white/10"
              )}
            >
              <Icon className="size-5 shrink-0" aria-hidden="true" />{item.label}
            </Link>
          );
        })}
      </nav>

      <div className="flex flex-col gap-4 bg-sidebar px-7 py-6">
        <div>
          <div className="mb-1.5 flex items-center justify-between text-metadata">
            <span className="font-semibold text-sidebar-foreground">Profile strength</span>
            <span className="font-semibold text-white">{completionPercent}% Complete</span>
          </div>
          <Progress value={completionPercent} className="h-1.5 bg-muted" />
        </div>

        <SignOutForm>
          <button
            type="submit"
            className="flex min-h-9 w-full items-center gap-3 rounded-lg text-sm font-medium text-[#a3a3a3] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <LogOut className="size-4" />
            Sign out
          </button>
        </SignOutForm>
      </div>
    </aside>
  );
}
