"use client";

import * as React from "react";
import { Building2, CheckCircle2, Lock, Pencil, Plus, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

export type PlatformPlanRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  priceInr: number;
  billingCycleDays: number;
  maxMembers: number | null;
  maxLocations: number | null;
  features: string[];
  isActive: boolean;
  sortOrder: number;
  isInternalTrial?: boolean;
};

type PlanFormState = {
  slug: string;
  name: string;
  description: string;
  priceInr: string;
  billingCycleDays: string;
  maxMembers: string;
  maxLocations: string;
  sortOrder: string;
  isActive: boolean;
};

const EMPTY_FORM: PlanFormState = {
  slug: "",
  name: "",
  description: "",
  priceInr: "999",
  billingCycleDays: "30",
  maxMembers: "",
  maxLocations: "1",
  sortOrder: "10",
  isActive: true,
};

export function SuperAdminPlansTab({
  rows,
  onCompleted,
  onFeedback,
}: {
  rows: Array<Record<string, unknown>>;
  onCompleted: () => Promise<void>;
  onFeedback: (fb: { type: "ok" | "err"; text: string }) => void;
}) {
  const plans = rows as unknown as PlatformPlanRow[];
  const [open, setOpen] = React.useState(false);
  const [editingSlug, setEditingSlug] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<PlanFormState>(EMPTY_FORM);
  const [saving, setSaving] = React.useState(false);
  const [togglingSlug, setTogglingSlug] = React.useState<string | null>(null);

  async function togglePlanVisibility(plan: PlatformPlanRow) {
    setTogglingSlug(plan.slug);
    try {
      const res = await fetch("/api/platform/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: plan.slug,
          name: plan.name,
          description: plan.description ?? null,
          priceInr: Number(plan.priceInr),
          billingCycleDays: plan.billingCycleDays,
          maxMembers: plan.maxMembers,
          maxLocations: plan.maxLocations,
          features: Array.isArray(plan.features) ? plan.features : undefined,
          sortOrder: plan.sortOrder ?? 10,
          isActive: !plan.isActive,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFeedback({ type: "err", text: data.error || "Could not update plan status" });
        return;
      }
      onFeedback({
        type: "ok",
        text: `${plan.name} is now ${!plan.isActive ? "active in billing" : "hidden from billing"}.`,
      });
      await onCompleted();
    } finally {
      setTogglingSlug(null);
    }
  }

  function openCreate() {
    setEditingSlug(null);
    setForm(EMPTY_FORM);
    setOpen(true);
  }

  function openEdit(plan: PlatformPlanRow) {
    setEditingSlug(plan.slug);
    setForm({
      slug: plan.slug,
      name: plan.name,
      description: plan.description ?? "",
      priceInr: String(plan.priceInr),
      billingCycleDays: String(plan.billingCycleDays),
      maxMembers: plan.maxMembers !== null ? String(plan.maxMembers) : "",
      maxLocations: plan.maxLocations !== null ? String(plan.maxLocations) : "",
      sortOrder: String(plan.sortOrder ?? 10),
      isActive: plan.isActive,
    });
    setOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const priceInr = Number(form.priceInr);
    const billingCycleDays = Number(form.billingCycleDays);
    if (!Number.isFinite(priceInr) || priceInr <= 0) {
      onFeedback({ type: "err", text: "Commercial plan price must be greater than ₹0." });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        slug: form.slug.trim().toLowerCase(),
        name: form.name.trim(),
        description: form.description.trim() || null,
        priceInr,
        billingCycleDays: Math.max(1, Math.trunc(billingCycleDays || 30)),
        maxMembers: form.maxMembers.trim() ? Number(form.maxMembers) : null,
        maxLocations: form.maxLocations.trim() ? Number(form.maxLocations) : null,
        sortOrder: form.sortOrder.trim() ? Number(form.sortOrder) : 10,
        isActive: form.isActive,
      };
      const res = await fetch("/api/platform/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFeedback({ type: "err", text: data.error || "Could not save plan" });
        return;
      }
      setOpen(false);
      onFeedback({ type: "ok", text: `Plan "${data.plan?.name ?? payload.name}" saved.` });
      await onCompleted();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 motion-safe:animate-[dashboard-enter_200ms_ease-out]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="outline">{plans.filter((p) => p.isActive).length} active</Badge>
          <span>·</span>
          <span>{plans.length} total plans</span>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus className="size-4" />
          New Plan
        </Button>
      </div>

      {plans.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No SaaS plans found.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => {
            const isLocked = Boolean(plan.isInternalTrial) || plan.slug === "trial-pro-48h";
            return (
              <Card
                key={plan.id}
                className={`gap-4 py-5 transition-all duration-200 hover:border-primary/40 ${
                  !plan.isActive ? "bg-muted/30" : ""
                }`}
              >
                <CardHeader className="px-5 pb-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <CardTitle className="truncate text-base">{plan.name || plan.slug || "Plan"}</CardTitle>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {plan.slug ?? ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isLocked ? (
                        <Badge variant="outline" className="gap-1 text-[10px]">
                          <Lock className="size-3" />
                          Locked
                        </Badge>
                      ) : plan.isActive ? (
                        <Badge className="gap-1 text-[10px]">
                          <CheckCircle2 className="size-3" />
                          Active
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="text-[10px]">
                          Retired
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="px-5 space-y-4">
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-bold tracking-tight tabular-nums">
                      ₹{Number(plan.priceInr).toLocaleString("en-IN")}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {plan.billingCycleDays === 365
                        ? "/ 1 year (365d)"
                        : `/ ${plan.billingCycleDays}d`}
                    </span>
                  </div>

                  {plan.description && (
                    <p className="line-clamp-2 text-xs text-muted-foreground">
                      {plan.description}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2.5 py-1 font-medium">
                      <Users className="size-3.5 text-primary" />
                      {plan.maxMembers === null ? "Unlimited" : plan.maxMembers} members
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2.5 py-1 font-medium">
                      <Building2 className="size-3.5 text-primary" />
                      {plan.maxLocations === null ? "Unlimited" : plan.maxLocations} branch
                      {plan.maxLocations === 1 ? "" : "es"}
                    </span>
                  </div>

                  {!isLocked && (
                    <div className="border-t pt-3 flex items-center justify-between gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2.5 text-xs"
                        disabled={togglingSlug === plan.slug}
                        onClick={() => void togglePlanVisibility(plan)}
                      >
                        {togglingSlug === plan.slug
                          ? "Updating…"
                          : plan.isActive
                            ? "Hide Plan"
                            : "Activate Plan"}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => openEdit(plan)}>
                        <Pencil className="size-3.5" />
                        Edit
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingSlug ? `Edit ${editingSlug}` : "Create Commercial Plan"}</DialogTitle>
            <DialogDescription>
              Updates reflect immediately in the owner billing catalog.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="plan-slug">Slug</Label>
                <Input
                  id="plan-slug"
                  value={form.slug}
                  disabled={Boolean(editingSlug)}
                  onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                  placeholder="pro-monthly"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plan-name">Display Name</Label>
                <Input
                  id="plan-name"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Pro Multi-Branch"
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="plan-desc">Short Description</Label>
              <Input
                id="plan-desc"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Multi-branch gyms with full analytics"
              />
            </div>

            <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="plan-price">Price (₹)</Label>
                <Input
                  id="plan-price"
                  type="number"
                  min={1}
                  value={form.priceInr}
                  onChange={(e) => setForm((f) => ({ ...f, priceInr: e.target.value }))}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="plan-days">Cycle (days)</Label>
                  <div className="flex items-center gap-1">
                    {[
                      { label: "30d", days: "30" },
                      { label: "1 Yr", days: "365" },
                    ].map((preset) => (
                      <button
                        key={preset.days}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, billingCycleDays: preset.days }))}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                          form.billingCycleDays === preset.days
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <Input
                  id="plan-days"
                  type="number"
                  min={1}
                  max={3660}
                  value={form.billingCycleDays}
                  onChange={(e) => setForm((f) => ({ ...f, billingCycleDays: e.target.value }))}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plan-members">Max Members</Label>
                <Input
                  id="plan-members"
                  type="number"
                  min={1}
                  value={form.maxMembers}
                  onChange={(e) => setForm((f) => ({ ...f, maxMembers: e.target.value }))}
                  placeholder="Unlimited"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plan-branches">Max Branches</Label>
                <Input
                  id="plan-branches"
                  type="number"
                  min={1}
                  value={form.maxLocations}
                  onChange={(e) => setForm((f) => ({ ...f, maxLocations: e.target.value }))}
                  placeholder="Unlimited"
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <Label htmlFor="plan-active" className="cursor-pointer text-sm">
                Visible in public &amp; billing catalog
              </Label>
              <input
                id="plan-active"
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
                className="h-4 w-4"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save Plan"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
