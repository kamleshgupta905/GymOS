"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Clock, Circle } from "lucide-react";
import type { AccountEntitlementSnapshot } from "@/lib/saas/entitlements";
import type { OnboardingChecklistItem } from "@/lib/saas/onboarding";
import { Button } from "@/components/ui/button";

function toTimestamp(val: Date | string | null | undefined): number | null {
  if (!val) return null;
  const ms = val instanceof Date ? val.getTime() : new Date(val).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function formatRemainingTime(expiresAt: Date | string | null | undefined, nowMs: number): string {
  const targetMs = toTimestamp(expiresAt);
  if (targetMs === null) return "—";
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return "Expired";
  const totalMinutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m remaining`;
}

export function TrialBannerAndChecklist({
  entitlement,
  checklist,
  completedCount,
  totalCount,
}: {
  entitlement: AccountEntitlementSnapshot;
  checklist: OnboardingChecklistItem[];
  completedCount: number;
  totalCount: number;
}) {
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [showChecklist, setShowChecklist] = React.useState(
    completedCount < totalCount,
  );

  React.useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const isTrial = entitlement.state === "ACTIVE_TRIAL";
  const isBlocked = !entitlement.canMutateWorkspace;
  const expiryValue =
    entitlement.activeSubscription?.currentPeriodEnd ?? entitlement.trialExpiresAt;
  const expiryMs = toTimestamp(expiryValue);
  const expiryFormatted =
    expiryMs !== null
      ? new Date(expiryMs).toLocaleString("en-IN", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : null;
  const remainingLabel = isTrial ? formatRemainingTime(expiryValue, nowMs) : null;
  const expiringSoon =
    isTrial && expiryMs !== null && expiryMs - nowMs <= 12 * 3600_000;

  return (
    <div className="space-y-4">
      {(isTrial || isBlocked) && (
        <div
          role={isBlocked ? "alert" : "status"}
          className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isBlocked
              ? "border-destructive/50 bg-destructive/10 text-foreground"
              : expiringSoon
                ? "border-amber-500/40 bg-amber-500/10 text-foreground"
                : "border-emerald-500/30 bg-emerald-500/10 text-foreground"
          }`}
        >
          <div className="flex items-start gap-3">
            {isBlocked ? (
              <AlertTriangle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
            ) : (
              <Clock className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5 text-sm">
              {isBlocked ? (
                <>
                  <p className="font-semibold">
                    {entitlement.state === "SUSPENDED"
                      ? "Workspace Suspended — Read-Only Mode"
                      : "48-Hour Trial / Pass Expired — Upgrade to Pro (₹3,499)"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    All your member and payment records remain safe. Complete YouPI-PG UPI payment for Pro Multi-Branch (₹3,499/mo) to resume member writes and billing immediately.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold">
                    48-Hour Pro Trial Active • {remainingLabel}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Trial ends {expiryFormatted ?? "in 48 hours"}. You can extend 48h for ₹1 or upgrade to Pro (₹3,499/mo) anytime via YouPI-PG.
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button asChild size="sm" variant={isBlocked ? "destructive" : "default"}>
              <Link href={isBlocked ? "/dashboard/billing?plan=pro-monthly" : "/dashboard/billing"}>
                {isBlocked ? "Pay Pro (₹3,499) via YouPI-PG" : "₹1 Pass / Plans & Billing"}
              </Link>
            </Button>
          </div>
        </div>
      )}

      {checklist.length > 0 && (
        <div className="rounded-xl border border-border bg-card">
          <button
            type="button"
            onClick={() => setShowChecklist((prev) => !prev)}
            className="w-full px-4 py-3 flex items-center justify-between text-left"
          >
            <div>
              <p className="text-sm font-semibold">
                Workspace Onboarding Checklist ({completedCount}/{totalCount} completed)
              </p>
              <p className="text-xs text-muted-foreground">
                Finish setting up your gym locations, plans, trainers, and first member.
              </p>
            </div>
            {showChecklist ? (
              <ChevronUp className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            )}
          </button>

          {showChecklist && (
            <div className="border-t border-border px-4 py-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {checklist.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  className="flex items-start gap-2.5 rounded-lg border border-border/70 p-2.5 hover:bg-muted/40 transition-colors"
                >
                  {item.completed ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-medium truncate">{item.label}</p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {item.detail}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
