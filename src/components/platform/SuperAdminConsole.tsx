"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  Eye,
  FileSearch,
  Layers,
  LifeBuoy,
  RefreshCw,
  ShieldCheck,
  Users,
  XCircle,
} from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PaymentGatewaySetup } from "@/components/platform/PaymentGatewaySetup";
import { SuperAdminOverview } from "@/components/platform/SuperAdminOverview";
import { SuperAdminPlansTab } from "@/components/platform/SuperAdminPlansTab";
import {
  SuperAdminAuditTab,
  SuperAdminGymsTab,
  SuperAdminOwnersTab,
  SuperAdminSubscriptionsTab,
  SuperAdminSupportTab,
  type PlatformAccountAction,
} from "@/components/platform/SuperAdminDirectoryTabs";
import {
  GrantFreeAccessDialog,
  type ComplimentaryTarget,
} from "@/components/platform/GrantFreeAccessDialog";
import {
  formatRelativeTime,
  getStatusDotClasses,
  getStatusPillClasses,
  type OverviewResponse,
  type SuperAdminTabId,
} from "@/components/platform/super-admin-types";

export function SuperAdminConsole({
  actorName,
  initialTab = "overview",
}: {
  actorName: string;
  initialTab?: "overview" | "payments";
}) {
  const [tab, setTab] = React.useState<SuperAdminTabId>(initialTab);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [overview, setOverview] = React.useState<OverviewResponse | null>(null);
  const [rowsState, setRowsState] = React.useState<{
    tab: SuperAdminTabId;
    items: Array<Record<string, unknown>>;
  }>({ tab: initialTab, items: [] });
  const [securityEvents, setSecurityEvents] = React.useState<Array<Record<string, unknown>>>([]);
  const [totalPages, setTotalPages] = React.useState(1);
  const [proofPreviewUrl, setProofPreviewUrl] = React.useState<string | null>(null);
  const [rejectReasonMap, setRejectReasonMap] = React.useState<Record<string, string>>({});
  const [actionReason, setActionReason] = React.useState("");
  const [grantTarget, setGrantTarget] = React.useState<ComplimentaryTarget | null>(null);
  const requestIdRef = React.useRef(0);

  const loadOverview = React.useCallback(async () => {
    try {
      const res = await fetch("/api/platform/overview", { cache: "no-store" });
      if (res.ok) {
        setOverview(await res.json());
      }
    } catch {
      /* Non-fatal if tab-specific fetch handles error feedback */
    }
  }, []);

  const loadData = React.useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: "15",
        ...(search.trim() ? { q: search.trim() } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
      });

      if (tab === "overview") {
        const res = await fetch("/api/platform/overview", { cache: "no-store" });
        if (requestIdRef.current !== reqId) return;
        if (res.ok) {
          setOverview(await res.json());
        } else {
          setFeedback({ type: "err", text: "Failed to load overview metrics" });
        }
      } else {
        const endpointMap: Record<Exclude<SuperAdminTabId, "overview">, string> = {
          gyms: `/api/platform/gyms?${qs}`,
          owners: `/api/platform/owners?${qs}`,
          subscriptions: `/api/platform/subscriptions?${qs}`,
          plans: "/api/platform/plans",
          payments: `/api/platform/payments?${qs}`,
          support: `/api/platform/support?${qs}`,
          audit: `/api/platform/audit-logs?${qs}`,
        };
        const res = await fetch(endpointMap[tab], { cache: "no-store" });
        const d = await res.json().catch(() => ({}));
        if (requestIdRef.current !== reqId) return;
        if (!res.ok) {
          setRowsState({ tab, items: [] });
          if (tab === "audit") setSecurityEvents([]);
          setTotalPages(1);
          setFeedback({ type: "err", text: d.error || "Failed to load platform records" });
          return;
        }
        if (tab === "plans") {
          setRowsState({ tab, items: Array.isArray(d.plans) ? d.plans : [] });
          setTotalPages(1);
        } else if (tab === "audit") {
          setRowsState({ tab, items: Array.isArray(d.auditLogs) ? d.auditLogs : [] });
          setSecurityEvents(Array.isArray(d.securityAndErrorEvents) ? d.securityAndErrorEvents : []);
          setTotalPages(d.pagination?.totalPages ?? 1);
        } else {
          setRowsState({ tab, items: Array.isArray(d.items) ? d.items : [] });
          setTotalPages(d.pagination?.totalPages ?? 1);
        }
      }
    } catch {
      if (requestIdRef.current === reqId) {
        setFeedback({ type: "err", text: "Failed to load platform records" });
      }
    } finally {
      if (requestIdRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [tab, page, search, statusFilter]);

  const rows = rowsState.tab === tab ? rowsState.items : [];

  React.useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const navigateTab = React.useCallback((nextTab: SuperAdminTabId, nextFilter = "") => {
    setFeedback(null);
    setRowsState({ tab: nextTab, items: [] });
    setSecurityEvents([]);
    setTotalPages(1);
    setTab(nextTab);
    setPage(1);
    setStatusFilter(nextFilter);
    setSearch("");
  }, []);

  const handleRefreshAll = async () => {
    await Promise.all([loadOverview(), loadData()]);
  };

  const handleVerifyPayment = async (paymentId: string, decision: "VERIFIED" | "REJECTED") => {
    const reason = (rejectReasonMap[paymentId] ?? "").trim();
    if (decision === "REJECTED" && !reason) {
      setFeedback({ type: "err", text: "Enter a rejection reason before rejecting a payment." });
      return;
    }
    const res = await fetch(`/api/platform/payments/${encodeURIComponent(paymentId)}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision,
        ...(decision === "REJECTED" ? { rejectionReason: reason } : {}),
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ type: "err", text: d.error || "Verification failed" });
      return;
    }
    setFeedback({ type: "ok", text: `Payment ${decision.toLowerCase()}.` });
    await handleRefreshAll();
  };

  const handlePreviewProof = async (proofKey: string) => {
    const res = await fetch(`/api/platform/payments?proofKey=${encodeURIComponent(proofKey)}`);
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.signed?.signedUrl) {
      setProofPreviewUrl(d.signed.signedUrl);
    } else {
      setFeedback({ type: "err", text: d.error || "Unable to sign private proof URL" });
    }
  };

  const handleAccountAction = async (
    accountId: string,
    action: PlatformAccountAction,
    opts?: { extraHours?: number; reason?: string },
  ) => {
    const reason =
      opts?.reason?.trim() ||
      actionReason.trim() ||
      `Super Admin ${action.toLowerCase().replaceAll("_", " ")}`;
    const payload =
      action === "EXTEND_TRIAL"
        ? { action, accountId, extraHours: opts?.extraHours ?? 48, reason }
        : { action, accountId, reason };
    const res = await fetch("/api/platform/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ type: "err", text: d.error || "Action failed" });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        action === "REVOKE_ACCESS"
          ? "Workspace access revoked and set to EXPIRED."
          : action === "EXTEND_TRIAL"
            ? `Extended trial (+${Math.round((opts?.extraHours ?? 48) / 24)}d / ${opts?.extraHours ?? 48}h).`
            : `Account status updated to ${d.account?.status ?? "updated"}.`,
    });
    await handleRefreshAll();
  };

  const handleToggleUserActive = async (userId: string, nextActive: boolean, label: string) => {
    const reason =
      actionReason.trim() ||
      `Super Admin ${nextActive ? "enabled" : "disabled"} owner login for ${label}`;
    const res = await fetch("/api/platform/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "SET_USER_ACTIVE",
        userId,
        isActive: nextActive,
        reason,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ type: "err", text: d.error || "Could not update user status" });
      return;
    }
    setFeedback({
      type: "ok",
      text: `${label} login ${nextActive ? "enabled" : "disabled"}.`,
    });
    await handleRefreshAll();
  };

  const handleUpdateTicket = async (
    ticketId: string,
    status: "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED",
  ) => {
    const res = await fetch("/api/platform/support", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticketId, status }),
    });
    if (res.ok) {
      setFeedback({ type: "ok", text: `Ticket marked ${status}.` });
      await handleRefreshAll();
    }
  };

  const pendingPaymentsCount = overview?.stats.pendingPayments ?? 0;
  const openTicketsCount = overview?.stats.openTickets ?? 0;

  const navTabs: Array<{
    id: SuperAdminTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "overview", label: "Overview", icon: ShieldCheck },
    { id: "payments", label: "UPI & Gateway", icon: CreditCard, badge: pendingPaymentsCount },
    { id: "gyms", label: "Gyms", icon: Building2 },
    { id: "owners", label: "Owners", icon: Users },
    { id: "subscriptions", label: "Subscriptions", icon: Layers },
    { id: "plans", label: "Plans", icon: CheckCircle2 },
    { id: "support", label: "Support", icon: LifeBuoy, badge: openTicketsCount },
    { id: "audit", label: "Audit", icon: FileSearch },
  ];

  const dbHealthy = overview?.health.database === "healthy";

  return (
    <div className="min-h-screen bg-muted/30 text-foreground">
      {/* Sticky Top Control Bar */}
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark size={34} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base sm:text-lg font-bold tracking-tight">
                  Platform Control
                </h1>
                <Badge className="hidden sm:inline-flex text-[10px]">Super Admin</Badge>
              </div>
              <p className="truncate text-[11px] text-muted-foreground">
                {actorName} · Isolated tenant governance
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {overview && (
              <div className="hidden md:inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-[11px] font-medium">
                <span
                  className={`size-2 rounded-full ${
                    dbHealthy
                      ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                      : "bg-rose-500"
                  }`}
                />
                <span>{dbHealthy ? "System Healthy" : "DB Issue"}</span>
              </div>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleRefreshAll()}
              disabled={loading}
              aria-label="Refresh platform data"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/dashboard">
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Workspace</span>
              </Link>
            </Button>
          </div>
        </div>

        {/* Scrollable Pill Navigation */}
        <div className="mx-auto max-w-7xl px-4 pb-2.5 sm:px-6">
          <nav
            aria-label="Platform sections"
            className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {navTabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTab(item.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all duration-150 ${
                    active
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "border border-transparent bg-muted/60 text-muted-foreground hover:border-border hover:bg-card hover:text-foreground"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`ml-0.5 rounded-full px-1.5 py-0 text-[10px] font-bold tabular-nums ${
                        active
                          ? "bg-white/25 text-white"
                          : "bg-amber-500/20 text-amber-700"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        {feedback && (
          <div
            role={feedback.type === "err" ? "alert" : "status"}
            className={`rounded-xl border px-4 py-3 text-sm flex items-center gap-2 motion-safe:animate-[dashboard-enter_160ms_ease-out] ${
              feedback.type === "ok"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700"
                : "border-destructive/40 bg-destructive/10 text-destructive"
            }`}
          >
            {feedback.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {tab !== "overview" && tab !== "plans" && (
          <div className="flex flex-wrap items-center gap-2.5">
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search by gym, owner, email, or UTR…"
              className="max-w-sm bg-card"
            />
            {tab === "payments" && (
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter payment status"
                className="h-9 cursor-pointer appearance-auto rounded-lg border border-input bg-card px-3 text-xs font-medium text-foreground [&_option]:bg-card [&_option]:text-foreground"
              >
                <option value="">All statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="VERIFIED">VERIFIED</option>
                <option value="REJECTED">REJECTED</option>
              </select>
            )}
            {(tab === "gyms" || tab === "subscriptions") && (
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter tenant status"
                className="h-9 cursor-pointer appearance-auto rounded-lg border border-input bg-card px-3 text-xs font-medium text-foreground [&_option]:bg-card [&_option]:text-foreground"
              >
                <option value="">All statuses</option>
                <option value="TRIAL">TRIAL</option>
                <option value="ACTIVE">ACTIVE</option>
                <option value="EXPIRED">EXPIRED</option>
                <option value="SUSPENDED">SUSPENDED</option>
              </select>
            )}
          </div>
        )}

        {tab === "overview" && (
          overview ? (
            <SuperAdminOverview overview={overview} onNavigate={navigateTab} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-36 rounded-xl" />
              ))}
            </div>
          )
        )}

        {tab === "payments" && (
          <div className="space-y-4 motion-safe:animate-[dashboard-enter_200ms_ease-out]">
            <PaymentGatewaySetup />
            {proofPreviewUrl && (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="text-sm">Private Signed Proof Preview (120s TTL)</CardTitle>
                  <Button variant="ghost" size="sm" onClick={() => setProofPreviewUrl(null)}>
                    Close
                  </Button>
                </CardHeader>
                <CardContent>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={proofPreviewUrl}
                    alt="UPI payment proof"
                    className="max-h-96 rounded-lg border border-border object-contain"
                  />
                </CardContent>
              </Card>
            )}

            {rows.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center space-y-1.5">
                  <CheckCircle2 className="mx-auto size-7 text-emerald-500" />
                  <p className="text-sm font-medium">No manual UPI payments in queue.</p>
                </CardContent>
              </Card>
            ) : (
              rows.map((p) => {
                const id = String(p.id);
                const account = p.account as { id: string; name: string; status: string } | undefined;
                const plan = p.plan as { name: string; slug: string } | undefined;
                const status = String(p.status);
                const proofKey = typeof p.screenshotStorageKey === "string" ? p.screenshotStorageKey : null;
                return (
                  <Card key={id} className="gap-3 py-4 transition-all hover:border-primary/35">
                    <CardContent className="px-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                      <div className="space-y-1.5 text-sm">
                        <div className="flex flex-wrap items-center gap-2 font-semibold">
                          <span>{account?.name ?? "Workspace"}</span>
                          <Badge
                            variant="outline"
                            className={`gap-1.5 text-[10px] ${getStatusPillClasses(status)}`}
                          >
                            <span className={`size-1.5 rounded-full ${getStatusDotClasses(status)}`} />
                            {status}
                          </Badge>
                          <span className="font-bold tabular-nums">
                            ₹{Number(p.amountInr).toLocaleString("en-IN")}
                          </span>
                          {plan?.name && (
                            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
                              {plan.name}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground font-mono">
                          UTR: {String(p.utrNumber)} · {formatRelativeTime(String(p.submittedAt))}
                        </p>
                        {Boolean(p.rejectionReason) && (
                          <p className="text-xs text-destructive">
                            Reason: {String(p.rejectionReason)}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {proofKey && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handlePreviewProof(proofKey)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Proof
                          </Button>
                        )}
                        {status === "PENDING" && (
                          <>
                            <Input
                              value={rejectReasonMap[id] ?? ""}
                              onChange={(e) =>
                                setRejectReasonMap((prev) => ({ ...prev, [id]: e.target.value }))
                              }
                              placeholder="Rejection reason if rejecting"
                              className="w-48 h-8 text-xs"
                            />
                            <Button
                              size="sm"
                              onClick={() => void handleVerifyPayment(id, "VERIFIED")}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => void handleVerifyPayment(id, "REJECTED")}
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Reject
                            </Button>
                          </>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        )}

        {loading && tab !== "overview" && rows.length === 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-36 rounded-xl" />
            ))}
          </div>
        ) : (
          <>
            {tab === "gyms" && (
              <SuperAdminGymsTab
                rows={rows}
                onOpenGrantModal={setGrantTarget}
                onAccountAction={handleAccountAction}
              />
            )}
            {tab === "owners" && (
              <SuperAdminOwnersTab
                rows={rows}
                onOpenGrantModal={setGrantTarget}
                onAccountAction={handleAccountAction}
                onToggleUserActive={handleToggleUserActive}
              />
            )}
            {tab === "subscriptions" && (
              <SuperAdminSubscriptionsTab
                rows={rows}
                actionReason={actionReason}
                onActionReasonChange={setActionReason}
                onAccountAction={handleAccountAction}
                onOpenGrantModal={setGrantTarget}
              />
            )}
            {tab === "plans" && (
              <SuperAdminPlansTab
                rows={rows}
                onCompleted={handleRefreshAll}
                onFeedback={setFeedback}
              />
            )}
            {tab === "support" && (
              <SuperAdminSupportTab rows={rows} onUpdateTicket={handleUpdateTicket} />
            )}
            {tab === "audit" && (
              <SuperAdminAuditTab rows={rows} securityEvents={securityEvents} />
            )}
          </>
        )}

        <GrantFreeAccessDialog
          target={grantTarget}
          open={grantTarget !== null}
          onOpenChange={(open) => {
            if (!open) setGrantTarget(null);
          }}
          onGranted={handleRefreshAll}
          onFeedback={setFeedback}
        />

        {totalPages > 1 && tab !== "overview" && tab !== "plans" && (
          <div className="flex items-center justify-between rounded-xl border bg-card px-4 py-2.5">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              Page {page} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </Button>
          </div>
        )}
      </main>
    </div>
  );
}
