"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown, Circle, Clock } from "lucide-react";
import type { AccountEntitlementSnapshot } from "@/lib/saas/entitlements";
import type { OnboardingChecklistItem } from "@/lib/saas/onboarding";
import { useGymMenu } from "@/components/dashboard/gym-menu-provider";
import { menuUrlVisible } from "@/lib/gym-menu";

const stateLabels = {
  SUSPENDED: "Workspace suspended",
  TRIAL_EXPIRED: "Free trial ended",
  SUBSCRIPTION_EXPIRED: "Subscription expired",
  DEMO_READ_ONLY: "Demo workspace",
} as const;

export function TrialBannerAndChecklist({
  entitlement,
  checklist,
  isSuperAdmin = false,
}: {
  entitlement: AccountEntitlementSnapshot;
  checklist: OnboardingChecklistItem[];
  isSuperAdmin?: boolean;
}) {
  const { preferences } = useGymMenu();
  const activeTrial = entitlement.state === "ACTIVE_TRIAL";
  const [minutes, setMinutes] = useState(
    Math.ceil(entitlement.trialRemainingSeconds / 60),
  );
  useEffect(() => {
    if (!activeTrial) return;
    const seconds = entitlement.trialRemainingSeconds;
    const started = performance.now();
    setMinutes(Math.ceil(seconds / 60));
    const timer = window.setInterval(() => {
      setMinutes(
        Math.max(
          0,
          Math.ceil((seconds - (performance.now() - started) / 1000) / 60),
        ),
      );
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [activeTrial, entitlement.trialRemainingSeconds]);

  const pending = checklist.filter(
    (item) => !item.completed && menuUrlVisible(item.href, preferences),
  );
  const label = isSuperAdmin
    ? null
    : activeTrial && minutes > 0
      ? `Free trial · ${minutes >= 60 ? `${Math.floor(minutes / 60)}h ` : ""}${minutes % 60}m left`
      : (stateLabels[entitlement.state as keyof typeof stateLabels] ??
        (activeTrial ? "Free trial ended" : null));
  const canSetUp = entitlement.canMutateWorkspace && pending.length > 0;
  if (!label && !canSetUp) return null;

  return (
    <div className="grid gap-2">
      {label && (
        <div
          role="status"
          className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border bg-card px-3 py-2 text-xs"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <Clock className="size-4 text-primary" aria-hidden="true" />
            {label}
          </span>
          <Link
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            href="/dashboard/billing"
          >
            View plans <ArrowRight className="size-3" aria-hidden="true" />
          </Link>
        </div>
      )}
      {canSetUp && (
        <details className="group rounded-lg border bg-card text-sm">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 [&::-webkit-details-marker]:hidden">
            <Check className="size-4 text-primary" aria-hidden="true" />
            <span className="font-medium">Set up your gym</span>
            <span className="text-xs text-muted-foreground">
              {pending.length} to do
            </span>
            <ChevronDown
              className="ml-auto size-4 motion-safe:transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <ul className="grid gap-1 border-t p-2 sm:grid-cols-2">
            {pending.map((item) => (
              <li key={item.id}>
                <Link
                  className="flex items-center gap-2 rounded-md px-2 py-2 text-xs hover:bg-muted"
                  href={item.href}
                >
                  <Circle
                    className="size-3 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
