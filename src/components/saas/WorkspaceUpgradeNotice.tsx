"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Ban, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

export type WorkspaceEntitlementState =
  | "ACTIVE_SUBSCRIPTION"
  | "ACTIVE_TRIAL"
  | "TRIAL_EXPIRED"
  | "SUBSCRIPTION_EXPIRED"
  | "SUSPENDED"
  | "DEMO_READ_ONLY"
  | "LEGACY_ACTIVE_UNMANAGED";

export type WorkspaceAccessInfo = {
  loaded: boolean;
  isSuperAdmin: boolean;
  state: WorkspaceEntitlementState | null;
  canMutateWorkspace: boolean;
  accountStatus: string | null;
};

const BLOCKED_CODES = new Set([
  "TRIAL_EXPIRED",
  "SUBSCRIPTION_EXPIRED",
  "ACCOUNT_SUSPENDED",
  "DEMO_READ_ONLY",
]);

export function useWorkspaceAccess(): WorkspaceAccessInfo {
  const [info, setInfo] = React.useState<WorkspaceAccessInfo>({
    loaded: false,
    isSuperAdmin: false,
    state: null,
    canMutateWorkspace: true,
    accountStatus: null,
  });

  React.useEffect(() => {
    let active = true;
    fetch("/api/saas/subscription", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json();
      })
      .then((data) => {
        if (!active || !data) return;
        const entitlement = data.entitlement as
          | {
              state?: WorkspaceEntitlementState;
              canMutateWorkspace?: boolean;
              accountStatus?: string;
            }
          | undefined;
        const isSuperAdmin = data.isSuperAdmin === true;
        setInfo({
          loaded: true,
          isSuperAdmin,
          state: entitlement?.state ?? null,
          canMutateWorkspace: isSuperAdmin || (entitlement?.canMutateWorkspace ?? true),
          accountStatus: entitlement?.accountStatus ?? null,
        });
      })
      .catch(() => {
        if (active) {
          setInfo((prev) => ({ ...prev, loaded: true }));
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return info;
}

export function extractApiError(
  payload: unknown,
  fallback = "Request failed",
  status?: number,
): {
  message: string;
  code: string | null;
  blockedState: "TRIAL_EXPIRED" | "SUBSCRIPTION_EXPIRED" | "SUSPENDED" | "DEMO_READ_ONLY" | null;
} {
  const obj =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};

  const code = typeof obj.code === "string" ? obj.code : null;
  const entState =
    typeof obj.entitlementState === "string" ? obj.entitlementState : null;

  let rawMessage = fallback;
  if (
    Array.isArray(obj.details) &&
    obj.details.length > 0 &&
    typeof obj.details[0] === "object" &&
    obj.details[0] !== null &&
    typeof (obj.details[0] as Record<string, unknown>).message === "string"
  ) {
    const firstIssue = obj.details[0] as { path?: unknown; message: string };
    const field =
      Array.isArray(firstIssue.path) && firstIssue.path.length > 0
        ? `${String(firstIssue.path[firstIssue.path.length - 1])}: `
        : "";
    rawMessage = `${field}${firstIssue.message}`;
  } else if (typeof obj.error === "string" && obj.error.trim()) {
    rawMessage = obj.error;
  } else if (
    obj.error &&
    typeof obj.error === "object" &&
    typeof (obj.error as Record<string, unknown>).message === "string"
  ) {
    rawMessage = String((obj.error as Record<string, unknown>).message);
  } else if (typeof obj.message === "string" && obj.message.trim()) {
    rawMessage = obj.message;
  }

  let blockedState:
    | "TRIAL_EXPIRED"
    | "SUBSCRIPTION_EXPIRED"
    | "SUSPENDED"
    | "DEMO_READ_ONLY"
    | null = null;

  if (code === "SUBSCRIPTION_EXPIRED" || entState === "SUBSCRIPTION_EXPIRED") {
    blockedState = "SUBSCRIPTION_EXPIRED";
  } else if (code === "TRIAL_EXPIRED" || entState === "TRIAL_EXPIRED") {
    blockedState = "TRIAL_EXPIRED";
  } else if (code === "ACCOUNT_SUSPENDED" || entState === "SUSPENDED") {
    blockedState = "SUSPENDED";
  } else if (code === "DEMO_READ_ONLY" || entState === "DEMO_READ_ONLY") {
    blockedState = "DEMO_READ_ONLY";
  } else if (status === 402 || (code && BLOCKED_CODES.has(code))) {
    blockedState = "TRIAL_EXPIRED";
  }

  if (blockedState === "TRIAL_EXPIRED") {
    return {
      message:
        "Your free trial has ended. You need a subscription plan to continue adding members or making updates.",
      code,
      blockedState,
    };
  }
  if (blockedState === "SUBSCRIPTION_EXPIRED") {
    return {
      message:
        "Your subscription has expired. Renew your plan to continue adding members or making updates.",
      code,
      blockedState,
    };
  }

  return { message: rawMessage, code, blockedState };
}

export function WorkspaceUpgradeNotice({
  state,
  className = "",
  actionLabel = "Take Subscription",
}: {
  state: string | null | undefined;
  className?: string;
  actionLabel?: string;
}) {
  if (
    state !== "TRIAL_EXPIRED" &&
    state !== "SUBSCRIPTION_EXPIRED" &&
    state !== "SUSPENDED" &&
    state !== "DEMO_READ_ONLY"
  ) {
    return null;
  }

  const isSuspended = state === "SUSPENDED";
  const isDemo = state === "DEMO_READ_ONLY";
  const isSubExpired = state === "SUBSCRIPTION_EXPIRED";

  const title = isSuspended
    ? "Workspace access is temporarily paused"
    : isDemo
      ? "Read-only demo workspace"
      : isSubExpired
        ? "Your subscription has expired"
        : "Your free trial has ended";

  const description = isSuspended
    ? "Changes are currently paused for this gym workspace. Please contact support or your platform administrator."
    : isDemo
      ? "This demo workspace lets you explore all screens safely without saving changes."
      : isSubExpired
        ? "Your existing gym records are completely safe. Renew your subscription plan to add new members or record updates."
        : "Aapka free trial khatam ho gaya hai — aage use karne ke liye subscription lena padega. Your existing data remains safe and readable.";

  return (
    <div
      role="alert"
      className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between motion-safe:animate-[dashboard-enter_180ms_ease-out] ${
        isSuspended
          ? "border-rose-300 bg-rose-50/90 text-rose-950"
          : "border-amber-300 bg-amber-50/95 text-amber-950"
      } ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-lg ${
            isSuspended
              ? "bg-rose-500/15 text-rose-700"
              : "bg-amber-500/20 text-amber-700"
          }`}
        >
          {isSuspended ? <Ban className="size-4" /> : <AlertTriangle className="size-4" />}
        </span>
        <div className="space-y-0.5 min-w-0">
          <p className="text-sm font-semibold tracking-tight">{title}</p>
          <p className="text-xs leading-relaxed opacity-90">{description}</p>
        </div>
      </div>

      {!isSuspended && !isDemo && (
        <Button asChild size="sm" className="shrink-0 gap-1.5 font-semibold">
          <Link href="/dashboard/billing">
            <Sparkles className="size-3.5" />
            {actionLabel}
            <ArrowRight className="size-3.5" />
          </Link>
        </Button>
      )}
    </div>
  );
}
