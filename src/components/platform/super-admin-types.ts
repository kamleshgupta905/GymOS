export type SuperAdminTabId =
  | "overview"
  | "payments"
  | "gyms"
  | "owners"
  | "subscriptions"
  | "plans"
  | "support"
  | "audit";

export type OverviewResponse = {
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
  health: {
    database: string;
    timestamp: string;
  };
  insights?: {
    verifiedRevenueInr: number;
    totalMembersAcrossGyms: number;
    liveOrdersCount: number;
    sandboxOrdersCount: number;
    ordersByStatus: Record<string, number>;
    recentOrders: Array<{
      id: string;
      accountName: string;
      planName: string;
      status: string;
      expectedAmountInr: number;
      isSandbox: boolean;
      createdAt: string;
    }>;
    recentGyms: Array<{
      id: string;
      name: string;
      slug: string | null;
      status: string;
      memberCount: number;
      createdAt: string;
    }>;
    planMix: Array<{ name: string; count: number }>;
    worker: {
      online: boolean;
      lastSeenAt: string | null;
      version: string | null;
    };
    latestCron: {
      jobName: string;
      status: string;
      startedAt: string;
      completedAt: string | null;
    } | null;
  };
};

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "—";
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (Math.abs(diffSec) < 60) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) {
    return diffMin > 0 ? `${diffMin}m ago` : `in ${Math.abs(diffMin)}m`;
  }
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 48) {
    return diffHr > 0 ? `${diffHr}h ago` : `in ${Math.abs(diffHr)}h`;
  }
  const diffDays = Math.round(diffHr / 24);
  return diffDays > 0 ? `${diffDays}d ago` : `in ${Math.abs(diffDays)}d`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function getStatusPillClasses(status: string | null | undefined): string {
  const s = String(status ?? "").toUpperCase();
  if (s === "ACTIVE" || s === "VERIFIED" || s === "RESOLVED" || s === "COMPLETED" || s === "HEALTHY") {
    return "border-emerald-500/30 bg-emerald-500/12 text-emerald-700";
  }
  if (s === "TRIAL" || s === "IN_PROGRESS" || s === "RECONCILED") {
    return "border-sky-500/30 bg-sky-500/12 text-sky-700";
  }
  if (s === "PENDING" || s === "PENDING_VERIFICATION" || s === "OPEN" || s === "OBSERVED_SUCCESS" || s === "RECONCILIATION_REQUIRED") {
    return "border-amber-500/35 bg-amber-500/12 text-amber-700";
  }
  if (s === "SUSPENDED" || s === "REJECTED" || s === "FAILED") {
    return "border-rose-500/35 bg-rose-500/12 text-rose-700";
  }
  return "border-border bg-muted text-muted-foreground";
}

export function getStatusDotClasses(status: string | null | undefined): string {
  const s = String(status ?? "").toUpperCase();
  if (s === "ACTIVE" || s === "VERIFIED" || s === "RESOLVED" || s === "COMPLETED" || s === "HEALTHY") {
    return "bg-emerald-500";
  }
  if (s === "TRIAL" || s === "IN_PROGRESS" || s === "RECONCILED") {
    return "bg-sky-500";
  }
  if (s === "PENDING" || s === "PENDING_VERIFICATION" || s === "OPEN") {
    return "bg-amber-500";
  }
  if (s === "SUSPENDED" || s === "REJECTED" || s === "FAILED") {
    return "bg-rose-500";
  }
  return "bg-muted-foreground/60";
}
