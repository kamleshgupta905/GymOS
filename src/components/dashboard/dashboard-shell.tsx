"use client";

import * as React from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { APP_NAME } from "@/lib/site-config";
import { AppSidebar } from "@/components/app-sidebar";
import { SiteHeader } from "@/components/site-header";
import type { GymOption } from "@/components/gym-selector";
import {
  MobileBottomNav,
  MobileSidebarCloseOnNavigate,
} from "@/components/dashboard/mobile-bottom-nav";
import { AssumeEmployeeViewBanner } from "@/components/dashboard/assume-employee-view-banner";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { Suspense } from "react";
import { LocaleProvider } from "@/components/i18n/locale-provider";
import { registerServiceWorker } from "@/lib/sw-register";

function PwaBootstrap() {
  React.useEffect(() => {
    void registerServiceWorker();
  }, []);
  return null;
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
      <Suspense fallback={null}>
        <AppSidebar
          variant="inset"
          collapsible="icon"
          side="left"
        />
      </Suspense>
      <SidebarInset className="min-h-screen overflow-x-hidden border-l border-border bg-muted/40 pb-[calc(4.25rem+env(safe-area-inset-bottom))] dark:bg-background md:pb-0">
        <MobileSidebarCloseOnNavigate />
        <SiteHeader initialGyms={initialGyms} initialGymId={initialGymId} />
        <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">
          <AssumeEmployeeViewBanner />
          {children}
        </div>
        <footer className="mt-auto border-t border-border/70 bg-card/40 px-4 py-4 md:px-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-foreground">{APP_NAME}</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                Tenant Isolated
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <Link href="/dashboard/billing" className="hover:text-foreground transition-colors">
                Plan & Billing
              </Link>
              <Link href="/pricing" className="hover:text-foreground transition-colors">
                Pricing
              </Link>
              <Link href="/contact" className="hover:text-foreground transition-colors">
                Support
              </Link>
              <Link href="/privacy" className="hover:text-foreground transition-colors">
                Privacy
              </Link>
              <Link href="/terms" className="hover:text-foreground transition-colors">
                Terms
              </Link>
            </div>
          </div>
        </footer>
        <MobileBottomNav />
      </SidebarInset>
    </SidebarProvider>
    </LocaleProvider>
  );
}
