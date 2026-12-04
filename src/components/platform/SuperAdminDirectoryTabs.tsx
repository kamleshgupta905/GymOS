"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  History,
  LifeBuoy,
  Mail,
  Phone,
  Shield,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  formatRelativeTime,
  formatShortDate,
  getStatusDotClasses,
  getStatusPillClasses,
} from "./super-admin-types";

type GymRow = {
  id: string;
  name: string;
  slug: string;
  email: string | null;
  phone: string | null;
  isDemo: boolean;
  createdAt: string;
  memberCount: number;
  account: { id: string; name: string; status: string; trialExpiresAt: string | null };
};

type OwnerRow = {
  membershipId: string;
  role: string;
  membershipActive: boolean;
  createdAt: string;
  user: {
    id: string;
    name: string;
    email: string | null;
    contactNumber: string | null;
    isActive: boolean;
    isSuperAdmin: boolean;
  };
  account: { id: string; name: string; status: string; trialExpiresAt: string | null };
};

type SubscriptionRow = {
  id: string;
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  createdAt: string;
  account: { id: string; name: string; status: string; trialExpiresAt: string | null };
  plan: { id: string; slug: string; name: string; priceInr: number };
};

type SupportRow = {
  id: string;
  subject: string;
  message: string;
  status: string;
  priority: string;
  adminNotes: string | null;
  createdAt: string;
  resolvedAt: string | null;
  Account?: { id: string; name: string; status: string };
  Gym?: { id: string; name: string; slug: string } | null;
  CreatedByUser?: { id: string; name: string; email: string | null };
};

type AuditRow = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: unknown;
  createdAt: string;
  user?: { id: string; name: string; email: string | null; isSuperAdmin: boolean } | null;
  gym?: { id: string; name: string; slug: string } | null;
};

type SecurityEventRow = {
  id: string;
  source: string;
  code: string;
  message: string;
  route: string | null;
  createdAt: string;
};

function EmptyBox({ label }: { label: string }) {
  return (
    <Card>
      <CardContent className="py-10 text-center text-sm text-muted-foreground">
        {label}
      </CardContent>
    </Card>
  );
}

export function SuperAdminGymsTab({ rows }: { rows: Array<Record<string, unknown>> }) {
  const gyms = rows as unknown as GymRow[];
  if (gyms.length === 0) return <EmptyBox label="No gyms matched your filter." />;

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 motion-safe:animate-[dashboard-enter_200ms_ease-out]">
      {gyms.map((gym) => (
        <Card
          key={gym.id}
          className="gap-3 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm"
        >
          <CardContent className="px-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-sm font-bold text-primary">
                  {gym.name.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{gym.name}</p>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    /{gym.slug}
                  </p>
                </div>
              </div>
              <Badge variant="outline" className={`gap-1.5 text-[10px] ${getStatusPillClasses(gym.account.status)}`}>
                <span className={`size-1.5 rounded-full ${getStatusDotClasses(gym.account.status)}`} />
                {gym.account.status}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 font-medium tabular-nums">
                <Users className="size-3.5 text-primary" />
                {gym.memberCount} members
              </span>
              {gym.account.trialExpiresAt && (
                <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-muted-foreground">
                  <Clock className="size-3" />
                  {formatShortDate(gym.account.trialExpiresAt)}
                </span>
              )}
              {gym.isDemo && (
                <Badge variant="secondary" className="text-[10px]">
                  Demo
                </Badge>
              )}
            </div>

            <div className="flex items-center justify-between border-t pt-2.5 text-xs">
              <span className="truncate text-muted-foreground">
                Joined {formatShortDate(gym.createdAt)}
              </span>
              <Button variant="outline" size="sm" asChild className="h-7 px-2.5 text-xs">
                <Link href={`/g/${encodeURIComponent(gym.slug)}`}>
                  Oversight
                  <ExternalLink className="size-3" />
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function SuperAdminOwnersTab({ rows }: { rows: Array<Record<string, unknown>> }) {
  const owners = rows as unknown as OwnerRow[];
  if (owners.length === 0) return <EmptyBox label="No owners matched your search." />;

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 motion-safe:animate-[dashboard-enter_200ms_ease-out]">
      {owners.map((row) => (
        <Card
          key={row.membershipId}
          className="gap-3 py-4 transition-all duration-200 hover:border-primary/35"
        >
          <CardContent className="px-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary text-sm font-bold text-foreground">
                  {row.user.name.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate font-semibold">{row.user.name}</p>
                    {row.user.isSuperAdmin && (
                      <Shield className="size-3.5 shrink-0 text-primary" aria-label="Super Admin" />
                    )}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{row.account.name}</p>
                </div>
              </div>
              <Badge
                variant="outline"
                className={`gap-1.5 text-[10px] ${getStatusPillClasses(row.account.status)}`}
              >
                <span className={`size-1.5 rounded-full ${getStatusDotClasses(row.account.status)}`} />
                {row.account.status}
              </Badge>
            </div>

            <div className="space-y-1 text-xs text-muted-foreground">
              {row.user.email && (
                <p className="flex items-center gap-1.5 truncate">
                  <Mail className="size-3.5 shrink-0" />
                  <span className="truncate">{row.user.email}</span>
                </p>
              )}
              {row.user.contactNumber && (
                <p className="flex items-center gap-1.5 truncate font-mono">
                  <Phone className="size-3.5 shrink-0" />
                  <span>{row.user.contactNumber}</span>
                </p>
              )}
            </div>

            <div className="flex items-center justify-between border-t pt-2.5 text-[11px] text-muted-foreground">
              <span>{row.user.isActive ? "Active user" : "Disabled"}</span>
              <span>Since {formatShortDate(row.createdAt)}</span>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function SuperAdminSubscriptionsTab({
  rows,
  actionReason,
  onActionReasonChange,
  onAccountAction,
}: {
  rows: Array<Record<string, unknown>>;
  actionReason: string;
  onActionReasonChange: (v: string) => void;
  onAccountAction: (
    accountId: string,
    action: "EXTEND_TRIAL" | "SUSPEND" | "UNSUSPEND",
  ) => Promise<void>;
}) {
  const subs = rows as unknown as SubscriptionRow[];
  const [busyKey, setBusyKey] = React.useState<string | null>(null);

  async function run(accountId: string, action: "EXTEND_TRIAL" | "SUSPEND" | "UNSUSPEND") {
    setBusyKey(`${accountId}:${action}`);
    try {
      await onAccountAction(accountId, action);
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-3 motion-safe:animate-[dashboard-enter_200ms_ease-out]">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
        <Input
          value={actionReason}
          onChange={(e) => onActionReasonChange(e.target.value)}
          placeholder="Audit reason for trial extension or suspension (optional)"
          className="flex-1 min-w-[220px] h-8 text-xs"
        />
        <div className="flex flex-wrap gap-1.5">
          {["Onboarding grace", "Billing check", "Policy hold"].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => onActionReasonChange(preset)}
              className="rounded-full border bg-muted/50 px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors"
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      {subs.length === 0 ? (
        <EmptyBox label="No subscriptions matched your filter." />
      ) : (
        <div className="grid gap-3">
          {subs.map((sub) => (
            <Card key={sub.id} className="gap-3 py-4 transition-all hover:border-primary/35">
              <CardContent className="px-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">{sub.account.name}</span>
                    <Badge variant="outline" className={`gap-1.5 text-[10px] ${getStatusPillClasses(sub.status)}`}>
                      <span className={`size-1.5 rounded-full ${getStatusDotClasses(sub.status)}`} />
                      {sub.status}
                    </Badge>
                    <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold">
                      {sub.plan.name} · ₹{sub.plan.priceInr.toLocaleString("en-IN")}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="size-3.5" />
                      Workspace: <strong className="text-foreground">{sub.account.status}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="size-3.5" />
                      {formatShortDate(sub.currentPeriodStart)} → {formatShortDate(sub.currentPeriodEnd)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyKey !== null}
                    onClick={() => void run(sub.account.id, "EXTEND_TRIAL")}
                  >
                    +48h Trial
                  </Button>
                  {sub.account.status === "SUSPENDED" ? (
                    <Button
                      size="sm"
                      disabled={busyKey !== null}
                      onClick={() => void run(sub.account.id, "UNSUSPEND")}
                    >
                      Unsuspend
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busyKey !== null}
                      onClick={() => void run(sub.account.id, "SUSPEND")}
                    >
                      Suspend
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function SuperAdminSupportTab({
  rows,
  onUpdateTicket,
}: {
  rows: Array<Record<string, unknown>>;
  onUpdateTicket: (
    ticketId: string,
    status: "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED",
  ) => Promise<void>;
}) {
  const tickets = rows as unknown as SupportRow[];
  if (tickets.length === 0) {
    return (
      <Card>
        <CardContent className="py-10 text-center space-y-2">
          <CheckCircle2 className="mx-auto size-8 text-emerald-500" />
          <p className="text-sm font-medium">Inbox zero — no open support tickets.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-3 motion-safe:animate-[dashboard-enter_200ms_ease-out]">
      {tickets.map((t) => (
        <Card key={t.id} className="gap-3 py-4 transition-all hover:border-primary/35">
          <CardContent className="px-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <LifeBuoy className="size-4 text-primary shrink-0" />
                <span className="font-semibold">{t.subject}</span>
                <Badge variant="outline" className={`text-[10px] ${getStatusPillClasses(t.status)}`}>
                  {t.status}
                </Badge>
                <Badge
                  variant="outline"
                  className={`text-[10px] ${
                    t.priority === "HIGH"
                      ? "border-rose-500/35 bg-rose-500/12 text-rose-700"
                      : "text-muted-foreground"
                  }`}
                >
                  {t.priority}
                </Badge>
              </div>
              <p className="line-clamp-2 text-xs text-muted-foreground">{t.message}</p>
              <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
                {t.Account && <span>Workspace: {t.Account.name}</span>}
                {t.CreatedByUser && <span>By: {t.CreatedByUser.name}</span>}
                <span>{formatRelativeTime(t.createdAt)}</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 shrink-0">
              {t.status !== "IN_PROGRESS" && t.status !== "RESOLVED" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void onUpdateTicket(t.id, "IN_PROGRESS")}
                >
                  In Progress
                </Button>
              )}
              {t.status !== "RESOLVED" && (
                <Button size="sm" onClick={() => void onUpdateTicket(t.id, "RESOLVED")}>
                  Resolve
                </Button>
              )}
              {t.status !== "CLOSED" && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void onUpdateTicket(t.id, "CLOSED")}
                >
                  Close
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function SuperAdminAuditTab({
  rows,
  securityEvents,
}: {
  rows: Array<Record<string, unknown>>;
  securityEvents: Array<Record<string, unknown>>;
}) {
  const audits = rows as unknown as AuditRow[];
  const errors = securityEvents as unknown as SecurityEventRow[];

  return (
    <div className="grid gap-4 lg:grid-cols-12 motion-safe:animate-[dashboard-enter_200ms_ease-out]">
      <Card className="lg:col-span-7 gap-3 py-5">
        <CardHeader className="px-5 pb-0">
          <CardTitle className="text-base flex items-center gap-2">
            <History className="size-4 text-primary" />
            Platform Audit Timeline
          </CardTitle>
        </CardHeader>
        <CardContent className="px-5">
          {audits.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">No audit events recorded.</p>
          ) : (
            <div className="divide-y rounded-xl border">
              {audits.map((ev) => (
                <details key={ev.id} className="group px-3.5 py-2.5 text-xs">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="size-2 shrink-0 rounded-full bg-primary" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">
                          {ev.action.replaceAll("_", " ")}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {ev.entityType}
                          {ev.gym ? ` · ${ev.gym.name}` : ""}
                          {ev.user ? ` · ${ev.user.name}` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-[11px] text-muted-foreground">
                      <span>{formatRelativeTime(ev.createdAt)}</span>
                      <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                    </div>
                  </summary>
                  {Boolean(ev.details) && (
                    <pre className="mt-2 overflow-x-auto rounded-lg bg-muted/60 p-2 font-mono text-[11px] text-muted-foreground">
                      {JSON.stringify(ev.details, null, 2)}
                    </pre>
                  )}
                </details>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-5 gap-3 py-5">
        <CardHeader className="px-5 pb-0">
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-500" />
            Security &amp; Error Events
          </CardTitle>
        </CardHeader>
        <CardContent className="px-5">
          {errors.length === 0 ? (
            <div className="rounded-xl border border-dashed py-8 text-center space-y-1.5">
              <CheckCircle2 className="mx-auto size-7 text-emerald-500" />
              <p className="text-xs font-medium">All clear — 0 recent system errors.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {errors.map((err) => (
                <div key={err.id} className="rounded-xl border p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="text-[10px]">
                      {err.source} · {err.code}
                    </Badge>
                    <span className="text-[11px] text-muted-foreground">
                      {formatRelativeTime(err.createdAt)}
                    </span>
                  </div>
                  <p className="text-foreground">{err.message}</p>
                  {err.route && (
                    <p className="font-mono text-[10px] text-muted-foreground">{err.route}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
