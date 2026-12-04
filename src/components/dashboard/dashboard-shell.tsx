"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { SiteHeader } from "@/components/site-header";
import type { GymOption } from "@/components/gym-selector";
import {
  MobileBottomNav,
  MobileSidebarCloseOnNavigate,
} from "@/components/dashboard/mobile-bottom-nav";
import { AssumeEmployeeViewBanner } from "@/components/dashboard/assume-employee-view-banner";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { LocaleProvider } from "@/components/i18n/locale-provider";
import { registerServiceWorker } from "@/lib/sw-register";
import {
  WorkspaceUpgradeNotice,
  useWorkspaceAccess,
} from "@/components/saas/WorkspaceUpgradeNotice";

function PwaBootstrap() {
  React.useEffect(() => {
    void registerServiceWorker();
  }, []);
  return null;
}

function DashboardWorkspaceBanner() {
  const pathname = usePathname();
  const access = useWorkspaceAccess();
  if (
    !access.loaded ||
    access.canMutateWorkspace ||
    pathname?.startsWith("/dashboard/billing") ||
    pathname?.startsWith("/dashboard/members/new")
  ) {
    return null;
  }
  return <WorkspaceUpgradeNotice state={access.state} />;
}

export function DashboardShell({
  children,
  initialGyms = [],
  initialGymId = null,
}: {
  children: React.ReactNode;
  initialGyms?: GymOption[];
  initialGymId?: string | null;
}) {
  return (
    <LocaleProvider>
    <PwaBootstrap />
    <SidebarProvider
      style={{
        "--sidebar-width": "16rem",
        "--sidebar-width-icon": "3rem",
      } as React.CSSProperties}
    >
      <AppSidebar variant="inset" collapsible="icon" side="left" />
      <SidebarInset className="min-h-screen overflow-x-hidden border-l border-border bg-muted/40 pb-[calc(4.25rem+env(safe-area-inset-bottom))] dark:bg-background md:pb-0">
        <MobileSidebarCloseOnNavigate />
        <SiteHeader initialGyms={initialGyms} initialGymId={initialGymId} />
        <div className="flex flex-1 flex-col gap-3 p-3 md:p-5 motion-safe:animate-[dashboard-enter_180ms_ease-out]">
          <AssumeEmployeeViewBanner />
          <DashboardWorkspaceBanner />
          {children}
        </div>
        <footer className="mt-auto flex flex-wrap justify-end gap-4 border-t px-4 py-3 text-xs text-muted-foreground">
          <Link href="/contact" className="hover:text-foreground">Support</Link>
          <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
          <Link href="/terms" className="hover:text-foreground">Terms</Link>
        </footer>
        <MobileBottomNav />
      </SidebarInset>
    </SidebarProvider>
    </LocaleProvider>
  );
}
