"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  FileSearch,
  Layers,
  LifeBuoy,
  RefreshCw,
  ShieldCheck,
  Users,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SuperAdminSandboxOrdersTab } from "@/components/platform/SuperAdminSandboxOrdersTab";
import { PaymentGatewaySetup } from "@/components/platform/PaymentGatewaySetup";

type TabId =
  | "overview"
  | "payments"
  | "sandbox"
  | "gyms"
  | "owners"
  | "subscriptions"
  | "plans"
  | "support"
  | "audit";

type OverviewResponse = {
  stats: {
    totalGyms: number;
    activeGyms: number;
    trialGyms: number;
    expiredGyms: number;
    suspendedGyms: number;
    pendingPayments: number;
    verifiedPayments: number;
    rejectedPayments: number;
    activeSubscriptions: number;
    expiringSubscriptions: number;
    openTickets: number;
    recentErrors24h: number;
  };
  health: { database: string; timestamp: string };
};

export function SuperAdminConsole({ actorName, initialTab="overview" }: { actorName: string; initialTab?:"overview"|"payments" }) {
  const [tab, setTab] = React.useState<TabId>(initialTab);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [overview, setOverview] = React.useState<OverviewResponse | null>(null);
  const [rows, setRows] = React.useState<Array<Record<string, unknown>>>([]);
  const [securityEvents, setSecurityEvents] = React.useState<Array<Record<string, unknown>>>([]);
  const [totalPages, setTotalPages] = React.useState(1);
  const [proofPreviewUrl, setProofPreviewUrl] = React.useState<string | null>(null);
  const [rejectReasonMap, setRejectReasonMap] = React.useState<Record<string, string>>({});
  const [actionReason, setActionReason] = React.useState("");

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: "15",
        ...(search.trim() ? { q: search.trim() } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
      });

      if (tab === "overview") {
        const res = await fetch("/api/platform/overview");
        if (res.ok) setOverview(await res.json());
      } else if (tab === "gyms") {
        const res = await fetch(`/api/platform/gyms?${qs}`);
        const d = await res.json();
        setRows(d.items ?? []);
        setTotalPages(d.pagination?.totalPages ?? 1);
      } else if (tab === "owners") {
        const res = await fetch(`/api/platform/owners?${qs}`);
        const d = await res.json();
        setRows(d.items ?? []);
        setTotalPages(d.pagination?.totalPages ?? 1);
      } else if (tab === "subscriptions") {
        const res = await fetch(`/api/platform/subscriptions?${qs}`);
        const d = await res.json();
        setRows(d.items ?? []);
        setTotalPages(d.pagination?.totalPages ?? 1);
      } else if (tab === "plans") {
        const res = await fetch("/api/platform/plans");
        const d = await res.json();
        setRows(d.plans ?? []);
        setTotalPages(1);
      } else if (tab === "payments") {
        const res = await fetch(`/api/platform/payments?${qs}`);
        const d = await res.json();
        setRows(d.items ?? []);
        setTotalPages(d.pagination?.totalPages ?? 1);
      } else if (tab === "sandbox") {
        const res = await fetch(`/api/platform/sandbox-orders?${qs}`);
        const d = await res.json();
        setRows(d.items ?? []);
        setTotalPages(d.pagination?.totalPages ?? 1);
      } else if (tab === "support") {
        const res = await fetch(`/api/platform/support?${qs}`);
        const d = await res.json();
        setRows(d.items ?? []);
        setTotalPages(d.pagination?.totalPages ?? 1);
      } else if (tab === "audit") {
        const res = await fetch(`/api/platform/audit-logs?${qs}`);
        const d = await res.json();
        setRows(d.auditLogs ?? []);
        setSecurityEvents(d.securityAndErrorEvents ?? []);
        setTotalPages(d.pagination?.totalPages ?? 1);
      }
    } catch {
      setFeedback({ type: "err", text: "Failed to load platform records" });
    } finally {
      setLoading(false);
    }
  }, [tab, page, search, statusFilter]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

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
    setFeedback({ type: "ok", text: `Payment ${decision.toLowerCase()} cleanly.` });
    await loadData();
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
    action: "EXTEND_TRIAL" | "SUSPEND" | "UNSUSPEND",
  ) => {
    const reason = actionReason.trim() || `Super Admin ${action.toLowerCase()}`;
    const res = await fetch("/api/platform/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        action === "EXTEND_TRIAL"
          ? { action, accountId, extraHours: 48, reason }
          : { action, accountId, reason },
      ),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ type: "err", text: d.error || "Action failed" });
      return;
    }
    setFeedback({ type: "ok", text: `Updated account status to ${d.account?.status ?? "updated"}.` });
    await loadData();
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
      await loadData();
    }
  };

  const navTabs: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "overview", label: "Overview", icon: ShieldCheck },
    { id: "payments", label: "UPI Verification", icon: CreditCard },
    { id: "sandbox", label: "YouPI-PG Sandbox", icon: Activity },
    { id: "gyms", label: "Gyms", icon: Building2 },
    { id: "owners", label: "Owners", icon: Users },
    { id: "subscriptions", label: "Subscriptions", icon: Layers },
    { id: "plans", label: "Plans", icon: CheckCircle2 },
    { id: "support", label: "Support", icon: LifeBuoy },
    { id: "audit", label: "Audit & Security", icon: FileSearch },
  ];

  return (
    <div className="min-h-screen bg-background text-foreground p-4 md:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight">GymOS Platform Administration</h1>
            <Badge variant="outline">Super Admin</Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Signed in as {actorName}. Tenant gym data remains isolated; financial actions are audit-logged.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href="/dashboard">Back to Workspace</Link>
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {navTabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <Button
              key={item.id}
              variant={active ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setTab(item.id);
                setPage(1);
                setStatusFilter("");
              }}
            >
              <Icon className="h-4 w-4 mr-1.5" />
              {item.label}
            </Button>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.type === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-destructive/40 bg-destructive/10 text-destructive"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {tab !== "overview" && tab !== "plans" && (
        <div className="flex flex-wrap items-center gap-3">
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by gym, owner, email, or UTR..."
            className="max-w-sm"
          />
          {tab === "payments" && (
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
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
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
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

      {tab === "overview" && overview && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Total Gyms", value: overview.stats.totalGyms },
              { label: "Active Gyms", value: overview.stats.activeGyms },
              { label: "Trial Gyms", value: overview.stats.trialGyms },
              { label: "Expired Gyms", value: overview.stats.expiredGyms },
              { label: "Suspended Gyms", value: overview.stats.suspendedGyms },
              { label: "Pending UPI Payments", value: overview.stats.pendingPayments },
              { label: "Verified Payments", value: overview.stats.verifiedPayments },
              { label: "Rejected Payments", value: overview.stats.rejectedPayments },
              { label: "Active Subscriptions", value: overview.stats.activeSubscriptions },
              { label: "Expiring Soon (3d)", value: overview.stats.expiringSubscriptions },
              { label: "Open Support Tickets", value: overview.stats.openTickets },
              { label: "Errors (24h)", value: overview.stats.recentErrors24h },
            ].map((kpi) => (
              <Card key={kpi.label}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground uppercase">
                    {kpi.label}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{kpi.value}</div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Activity className="h-4 w-4 text-primary" />
                System Health
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm flex flex-wrap gap-6">
              <div>
                Database:{" "}
                <Badge variant={overview.health.database === "healthy" ? "default" : "destructive"}>
                  {overview.health.database}
                </Badge>
              </div>
              <div className="text-muted-foreground">
                Authoritative Clock: {overview.health.timestamp}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "payments" && (
        <div className="space-y-4">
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
                  className="max-h-96 rounded-md border border-border object-contain"
                />
              </CardContent>
            </Card>
          )}

          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No SaaS UPI payments matched.</p>
          ) : (
            rows.map((p) => {
              const id = String(p.id);
              const account = p.account as { id: string; name: string; status: string } | undefined;
              const plan = p.plan as { name: string; slug: string } | undefined;
              const status = String(p.status);
              const proofKey = typeof p.screenshotStorageKey === "string" ? p.screenshotStorageKey : null;
              return (
                <Card key={id}>
                  <CardContent className="p-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                    <div className="space-y-1 text-sm">
                      <div className="flex items-center gap-2 font-semibold">
                        <span>{account?.name ?? "Workspace"}</span>
                        <Badge variant="outline">{status}</Badge>
                        <span>₹{String(p.amountInr)}</span>
                        <span className="text-muted-foreground">({plan?.name})</span>
                      </div>
                      <p className="text-xs text-muted-foreground font-mono">
                        UTR: {String(p.utrNumber)} | Submitted: {String(p.submittedAt).slice(0, 19)}
                      </p>
                      {Boolean(p.rejectionReason) && (
                        <p className="text-xs text-destructive">Reason: {String(p.rejectionReason)}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {proofKey && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handlePreviewProof(proofKey)}
                        >
                          View Private Proof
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
                            <CheckCircle2 className="h-4 w-4 mr-1" />
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => void handleVerifyPayment(id, "REJECTED")}
                          >
                            <XCircle className="h-4 w-4 mr-1" />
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

      {tab === "sandbox" && (
        <SuperAdminSandboxOrdersTab
          rows={rows}
          onCompleted={loadData}
          onFeedback={setFeedback}
        />
      )}

      {(tab === "gyms" || tab === "owners" || tab === "subscriptions" || tab === "plans" || tab === "support" || tab === "audit") && (
        <div className="space-y-3">
          {tab === "subscriptions" && (
            <Input
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder="Audit reason for trial extension or suspend/unsuspend actions"
              className="max-w-lg"
            />
          )}

          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No records found.</p>
          ) : (
            rows.map((row, idx) => {
              const id = String(row.id ?? row.membershipId ?? idx);
              const acc = row.account as { id: string; name: string; status: string } | undefined;
              return (
                <Card key={id}>
                  <CardContent className="p-4 text-sm flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="font-medium flex flex-wrap items-center gap-2">
                        <span>
                          {String(
                            row.name ??
                              (row.user as { name?: string } | undefined)?.name ??
                              acc?.name ??
                              row.subject ??
                              row.action ??
                              id,
                          )}
                        </span>
                        {Boolean(row.status || acc?.status) && (
                          <Badge variant="outline">{String(row.status ?? acc?.status)}</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground font-mono">
                        {JSON.stringify(row).slice(0, 220)}
                      </p>
                    </div>

                    {tab === "gyms" && typeof row.slug === "string" && (
                      <Button variant="outline" size="sm" asChild>
                        <Link href={`/g/${encodeURIComponent(row.slug)}`}>Oversight View</Link>
                      </Button>
                    )}

                    {tab === "subscriptions" && acc?.id && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleAccountAction(acc.id, "EXTEND_TRIAL")}
                        >
                          +48h Trial
                        </Button>
                        {acc.status === "SUSPENDED" ? (
                          <Button
                            size="sm"
                            onClick={() => void handleAccountAction(acc.id, "UNSUSPEND")}
                          >
                            Unsuspend
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => void handleAccountAction(acc.id, "SUSPEND")}
                          >
                            Suspend
                          </Button>
                        )}
                      </div>
                    )}

                    {tab === "support" && (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleUpdateTicket(id, "IN_PROGRESS")}
                        >
                          In Progress
                        </Button>
                        <Button size="sm" onClick={() => void handleUpdateTicket(id, "RESOLVED")}>
                          Resolve
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}

          {tab === "audit" && securityEvents.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-500" />
                  Recent Security & System Error Events
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs font-mono">
                {securityEvents.map((ev) => (
                  <div key={String(ev.id)} className="border-b border-border pb-1">
                    [{String(ev.source)}] {String(ev.code)} — {String(ev.message)} (
                    {String(ev.createdAt).slice(0, 19)})
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Previous
          </Button>
          <span className="text-xs text-muted-foreground">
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
    </div>
  );
}
