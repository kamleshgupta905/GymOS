"use client";

import * as React from "react";
import { CheckCircle2, Gift, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PlatformPlanRow } from "./SuperAdminPlansTab";

export type ComplimentaryTarget = {
  accountId: string;
  accountName: string;
  currentStatus: string;
};

const DURATION_PRESETS = [
  { label: "7 Days", days: 7 },
  { label: "30 Days", days: 30 },
  { label: "90 Days", days: 90 },
  { label: "1 Year", days: 365 },
  { label: "10 Years", days: 3650 },
] as const;

const REASON_PRESETS = [
  "Complimentary Super Admin grant",
  "Founder / partner gym access",
  "Offline settlement confirmed",
  "Onboarding extended grace",
] as const;

export function GrantFreeAccessDialog({
  target,
  open,
  onOpenChange,
  onGranted,
  onFeedback,
}: {
  target: ComplimentaryTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGranted: () => Promise<void>;
  onFeedback: (fb: { type: "ok" | "err"; text: string }) => void;
}) {
  const [plans, setPlans] = React.useState<PlatformPlanRow[]>([]);
  const [loadingPlans, setLoadingPlans] = React.useState(false);
  const [planId, setPlanId] = React.useState("");
  const [durationDays, setDurationDays] = React.useState("30");
  const [reason, setReason] = React.useState<string>(REASON_PRESETS[0]);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!open) return;
    let active = true;
    setError("");
    setLoadingPlans(true);
    fetch("/api/platform/plans", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        const catalog = ((data.plans ?? []) as PlatformPlanRow[]).filter(
          (p) => !p.isInternalTrial && p.slug !== "trial-pro-48h",
        );
        setPlans(catalog);
        const preferred = catalog.find((p) => p.isActive) ?? catalog[0];
        if (preferred) {
          setPlanId((prev) =>
            catalog.some((c) => c.id === prev) ? prev : preferred.id,
          );
          setDurationDays(String(preferred.billingCycleDays || 30));
        }
      })
      .catch(() => {
        if (active) setError("Could not load commercial plans.");
      })
      .finally(() => {
        if (active) setLoadingPlans(false);
      });

    return () => {
      active = false;
    };
  }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    if (!planId) {
      setError("Please select a commercial plan.");
      return;
    }
    const days = Math.trunc(Number(durationDays));
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      setError("Duration must be between 1 and 3650 days.");
      return;
    }
    const trimmedReason = reason.trim() || REASON_PRESETS[0];

    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/platform/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "GRANT_COMPLIMENTARY_PLAN",
          accountId: target.accountId,
          planId,
          durationDays: days,
          reason: trimmedReason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Failed to grant complimentary access.");
        return;
      }
      const grantedPlanName = data.subscription?.planName ?? "selected plan";
      onFeedback({
        type: "ok",
        text: `Granted ${days}d complimentary "${grantedPlanName}" access to ${target.accountName} without payment.`,
      });
      onOpenChange(false);
      await onGranted();
    } catch {
      setError("Network error while granting access.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-lg bg-emerald-500/12 text-emerald-700">
              <Gift className="size-4" />
            </span>
            Grant Free Plan Access
          </DialogTitle>
          <DialogDescription>
            Activate{" "}
            <strong className="text-foreground">{target?.accountName ?? "workspace"}</strong>{" "}
            without payment. Only Super Admin can perform this action; every grant is logged.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>Select Plan</Label>
            {loadingPlans ? (
              <div className="flex items-center gap-2 rounded-lg border p-3 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                Loading plans…
              </div>
            ) : plans.length === 0 ? (
              <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
                No commercial plans exist yet. Create one in the Plans tab first.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {plans.map((p) => {
                  const selected = planId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setPlanId(p.id);
                        setDurationDays(String(p.billingCycleDays || 30));
                      }}
                      className={`flex items-start justify-between gap-2 rounded-xl border p-3 text-left transition-all ${
                        selected
                          ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                          : "bg-card hover:border-primary/40"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{p.name}</p>
                        <p className="text-xs text-muted-foreground">
                          ₹{Number(p.priceInr).toLocaleString("en-IN")} ·{" "}
                          {p.maxMembers === null ? "Unlimited members" : `${p.maxMembers} members`}
                        </p>
                      </div>
                      {selected ? (
                        <CheckCircle2 className="size-4 shrink-0 text-primary" />
                      ) : !p.isActive ? (
                        <Badge variant="secondary" className="text-[10px]">
                          Hidden
                        </Badge>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="grant-days">Access Duration (Days)</Label>
            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((preset) => (
                <button
                  key={preset.days}
                  type="button"
                  onClick={() => setDurationDays(String(preset.days))}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    Number(durationDays) === preset.days
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-muted/50 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <Input
              id="grant-days"
              type="number"
              min={1}
              max={3650}
              value={durationDays}
              onChange={(e) => setDurationDays(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="grant-reason">Audit Reason</Label>
            <Input
              id="grant-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={3}
              maxLength={500}
              required
            />
            <div className="flex flex-wrap gap-1.5">
              {REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className="rounded-full border bg-muted/40 px-2.5 py-0.5 text-[11px] text-muted-foreground hover:border-primary/40 hover:text-foreground"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !planId || loadingPlans}>
              {submitting ? "Granting…" : "Activate Free Access"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
