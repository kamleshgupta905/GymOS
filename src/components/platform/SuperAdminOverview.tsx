"use client";

import * as React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Clock,
  CreditCard,
  Database,
  IndianRupee,
  Layers,
  LifeBuoy,
  Radio,
  ShieldCheck,
  Smartphone,
  Users,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePaymentAvailability } from "@/components/saas/payment-availability";
import {
  formatRelativeTime,
  getStatusDotClasses,
  getStatusPillClasses,
  type OverviewResponse,
  type SuperAdminTabId,
} from "./super-admin-types";

const LIFECYCLE_COLORS = {
  Active: "#10b981",
  Trial: "#0ea5e9",
  Expired: "#f59e0b",
  Suspended: "#f43f5e",
} as const;

export function SuperAdminOverview({
  overview,
  onNavigate,
}: {
  overview: OverviewResponse;
  onNavigate: (tab: SuperAdminTabId, statusFilter?: string) => void;
}) {
  const { stats, health, insights } = overview;
  const gateway = usePaymentAvailability();
  const gatewayOnline = gateway.data?.available === true && !gateway.error;

  const totalTenants = Math.max(stats.totalGyms, 1);
  const lifecycleData = [
    { name: "Active", value: stats.activeGyms, color: LIFECYCLE_COLORS.Active, filter: "ACTIVE" },
    { name: "Trial", value: stats.trialGyms, color: LIFECYCLE_COLORS.Trial, filter: "TRIAL" },
    { name: "Expired", value: stats.expiredGyms, color: LIFECYCLE_COLORS.Expired, filter: "EXPIRED" },
    { name: "Suspended", value: stats.suspendedGyms, color: LIFECYCLE_COLORS.Suspended, filter: "SUSPENDED" },
  ];
  const nonZeroLifecycle = lifecycleData.filter((d) => d.value > 0);

  const ordersMap = insights?.ordersByStatus ?? {};
  const pipelineData = [
    {
      stage: "Verified",
      count: stats.verifiedPayments + (ordersMap.VERIFIED ?? 0),
      fill: "#10b981",
    },
    {
      stage: "Pending",
      count: stats.pendingPayments + (ordersMap.PENDING ?? 0),
      fill: "#f59e0b",
    },
    {
      stage: "Expired",
      count: ordersMap.EXPIRED ?? 0,
      fill: "#64748b",
    },
    {
      stage: "Failed/Rej",
      count: stats.rejectedPayments + (ordersMap.FAILED ?? 0) + (ordersMap.REJECTED ?? 0) + (ordersMap.CANCELLED ?? 0),
      fill: "#f43f5e",
    },
  ];

  const verifiedRevenue = insights?.verifiedRevenueInr ?? 0;
  const totalMembers = insights?.totalMembersAcrossGyms ?? 0;

  return (
    <div className="space-y-5 motion-safe:animate-[dashboard-enter_200ms_ease-out]">
      {/* System Pulse Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 shadow-xs transition-colors hover:border-primary/30">
          <div className="flex items-center gap-2 min-w-0">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-500/12 text-emerald-600">
              <Database className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted-foreground">Database</p>
              <p className="truncate text-xs font-semibold">
                {health.database === "healthy" ? "Healthy" : "Unhealthy"}
              </p>
            </div>
          </div>
          <span
            className={`size-2.5 shrink-0 rounded-full ${
              health.database === "healthy"
                ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                : "bg-rose-500"
            }`}
          />
        </div>

        <button
          type="button"
          onClick={() => onNavigate("payments")}
          className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/40"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`grid size-8 shrink-0 place-items-center rounded-lg ${
                gatewayOnline ? "bg-emerald-500/12 text-emerald-600" : "bg-amber-500/12 text-amber-600"
              }`}
            >
              <Smartphone className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted-foreground">UPI Gateway</p>
              <p className="truncate text-xs font-semibold">
                {gateway.isLoading
                  ? "Checking…"
                  : gatewayOnline
                    ? gateway.data?.provider === "PAYLUMA"
                      ? gateway.data.mode === "test"
                        ? "Payluma Test"
                        : "Payluma Active"
                      : "Payluma Online"
                    : "Offline"}
              </p>
            </div>
          </div>
          <span
            className={`size-2.5 shrink-0 rounded-full ${
              gatewayOnline
                ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                : "bg-amber-500"
            }`}
          />
        </button>

        <div className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 shadow-xs transition-colors hover:border-primary/30">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`grid size-8 shrink-0 place-items-center rounded-lg ${
                insights?.worker.online ? "bg-emerald-500/12 text-emerald-600" : "bg-muted text-muted-foreground"
              }`}
            >
              <Radio className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted-foreground">WA Worker</p>
              <p className="truncate text-xs font-semibold">
                {insights?.worker.online
                  ? "Live"
                  : insights?.worker.lastSeenAt
                    ? formatRelativeTime(insights.worker.lastSeenAt)
                    : "Idle"}
              </p>
            </div>
          </div>
          <span
            className={`size-2.5 shrink-0 rounded-full ${
              insights?.worker.online
                ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                : "bg-slate-400"
            }`}
          />
        </div>

        <button
          type="button"
          onClick={() => onNavigate("audit")}
          className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/40"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`grid size-8 shrink-0 place-items-center rounded-lg ${
                stats.recentErrors24h > 0
                  ? "bg-rose-500/12 text-rose-600"
                  : "bg-sky-500/12 text-sky-600"
              }`}
            >
              <Clock className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted-foreground">Daily Cron</p>
              <p className="truncate text-xs font-semibold">
                {insights?.latestCron
                  ? `${insights.latestCron.status === "COMPLETED" ? "OK" : insights.latestCron.status} · ${formatRelativeTime(insights.latestCron.startedAt)}`
                  : `${stats.recentErrors24h} err / 24h`}
              </p>
            </div>
          </div>
          <span
            className={`size-2.5 shrink-0 rounded-full ${
              stats.recentErrors24h > 0 ? "bg-rose-500" : "bg-emerald-500"
            }`}
          />
        </button>
      </div>

      {/* 4 Hero KPI Cards */}
      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <Card
          onClick={() => onNavigate("gyms")}
          className="cursor-pointer gap-3 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
        >
          <CardContent className="px-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Gyms
              </span>
              <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
                <Building2 className="size-4" />
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-bold tracking-tight tabular-nums">
                {stats.totalGyms}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {totalMembers.toLocaleString("en-IN")} members
              </span>
            </div>
            {/* Stacked proportional progress bar */}
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
              {lifecycleData.map((seg) =>
                seg.value > 0 ? (
                  <div
                    key={seg.name}
                    style={{
                      width: `${(seg.value / totalTenants) * 100}%`,
                      backgroundColor: seg.color,
                    }}
                    title={`${seg.name}: ${seg.value}`}
                    className="h-full transition-all duration-500"
                  />
                ) : null,
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-emerald-500" />
                {stats.activeGyms} Active
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-sky-500" />
                {stats.trialGyms} Trial
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-amber-500" />
                {stats.expiredGyms} Expired
              </span>
            </div>
          </CardContent>
        </Card>

        <Card
          onClick={() => onNavigate("payments")}
          className="cursor-pointer gap-3 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
        >
          <CardContent className="px-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Verified SaaS Revenue
              </span>
              <span className="grid size-9 place-items-center rounded-xl bg-emerald-500/12 text-emerald-600">
                <IndianRupee className="size-4" />
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-bold tracking-tight tabular-nums">
                ₹{verifiedRevenue.toLocaleString("en-IN")}
              </span>
              <Badge
                variant="outline"
                className={
                  stats.pendingPayments > 0
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700"
                }
              >
                {stats.pendingPayments} pending UPI
              </Badge>
            </div>
            <div className="flex items-center justify-between border-t pt-2.5 text-xs text-muted-foreground">
              <span>{stats.verifiedPayments + (ordersMap.VERIFIED ?? 0)} verified</span>
              <span>{insights?.liveOrdersCount ?? 0} live orders</span>
            </div>
          </CardContent>
        </Card>

        <Card
          onClick={() => onNavigate("subscriptions")}
          className="cursor-pointer gap-3 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
        >
          <CardContent className="px-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Subscriptions
              </span>
              <span className="grid size-9 place-items-center rounded-xl bg-violet-500/12 text-violet-600">
                <Layers className="size-4" />
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-bold tracking-tight tabular-nums">
                {stats.activeSubscriptions}
              </span>
              <Badge
                variant="outline"
                className={
                  stats.expiringSubscriptions > 0
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700"
                    : "text-muted-foreground"
                }
              >
                {stats.expiringSubscriptions} expiring ≤3d
              </Badge>
            </div>
            <div className="flex flex-wrap gap-1.5 border-t pt-2.5">
              {(insights?.planMix ?? []).slice(0, 3).map((pm) => (
                <span
                  key={pm.name}
                  className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground"
                >
                  {pm.name}: {pm.count}
                </span>
              ))}
              {(!insights?.planMix || insights.planMix.length === 0) && (
                <span className="text-xs text-muted-foreground">Active &amp; trial breakdown</span>
              )}
            </div>
          </CardContent>
        </Card>

        <Card
          onClick={() => onNavigate(stats.openTickets > 0 ? "support" : "audit")}
          className="cursor-pointer gap-3 py-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
        >
          <CardContent className="px-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Support &amp; Alerts
              </span>
              <span className="grid size-9 place-items-center rounded-xl bg-amber-500/12 text-amber-600">
                <ShieldCheck className="size-4" />
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-bold tracking-tight tabular-nums">
                {stats.openTickets}
              </span>
              <Badge
                variant="outline"
                className={
                  stats.recentErrors24h > 0
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-700"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700"
                }
              >
                {stats.recentErrors24h} errors · 24h
              </Badge>
            </div>
            <div className="flex items-center justify-between border-t pt-2.5 text-xs text-muted-foreground">
              <span>Open tickets</span>
              <span>{stats.suspendedGyms} suspended gyms</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Visual Charts Row */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Tenant Lifecycle Donut */}
        <Card className="lg:col-span-5 gap-3 py-5">
          <CardHeader className="px-5 pb-0">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <Building2 className="size-4 text-primary" />
                Tenant Lifecycle
              </CardTitle>
              <span className="text-xs text-muted-foreground tabular-nums">
                {stats.totalGyms} total
              </span>
            </div>
          </CardHeader>
          <CardContent className="px-5">
            <div className="grid items-center gap-4 sm:grid-cols-2">
              <div className="relative h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={
                        nonZeroLifecycle.length > 0
                          ? nonZeroLifecycle
                          : [{ name: "None", value: 1, color: "#e2e8f0" }]
                      }
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={76}
                      paddingAngle={nonZeroLifecycle.length > 1 ? 4 : 0}
                      stroke="none"
                    >
                      {(nonZeroLifecycle.length > 0
                        ? nonZeroLifecycle
                        : [{ name: "None", value: 1, color: "#e2e8f0" }]
                      ).map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        borderRadius: "10px",
                        border: "1px solid hsl(var(--border))",
                        backgroundColor: "hsl(var(--card))",
                        fontSize: "12px",
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-bold tabular-nums">{stats.totalGyms}</span>
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Gyms
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                {lifecycleData.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => onNavigate("gyms", item.filter)}
                    className="flex w-full items-center justify-between rounded-lg border border-transparent px-2.5 py-1.5 text-xs transition-colors hover:border-border hover:bg-muted/60"
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <span
                        className="size-2.5 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      {item.name}
                    </span>
                    <span className="font-bold tabular-nums">{item.value}</span>
                  </button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Payment & Checkout Pipeline Bar Chart */}
        <Card className="lg:col-span-7 gap-3 py-5">
          <CardHeader className="px-5 pb-0">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <CreditCard className="size-4 text-primary" />
                Checkout &amp; UPI Pipeline
              </CardTitle>
              <span className="text-xs text-muted-foreground tabular-nums">
                {(insights?.liveOrdersCount ?? 0) + (insights?.sandboxOrdersCount ?? 0) + stats.verifiedPayments + stats.pendingPayments + stats.rejectedPayments} orders
              </span>
            </div>
          </CardHeader>
          <CardContent className="px-5">
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={pipelineData} margin={{ top: 10, right: 10, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <XAxis
                    dataKey="stage"
                    tickLine={false}
                    axisLine={false}
                    fontSize={12}
                    tick={{ fill: "hsl(var(--muted-foreground))" }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    fontSize={11}
                    tick={{ fill: "hsl(var(--muted-foreground))" }}
                  />
                  <Tooltip
                    cursor={{ fill: "hsl(var(--muted) / 0.5)" }}
                    contentStyle={{
                      borderRadius: "10px",
                      border: "1px solid hsl(var(--border))",
                      backgroundColor: "hsl(var(--card))",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="count" radius={[8, 8, 0, 0]} maxBarSize={48}>
                    {pipelineData.map((entry) => (
                      <Cell key={entry.stage} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Bottom Row: Attention Queue + Recent Live Activity */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Attention Queue */}
        <Card className="lg:col-span-5 gap-3 py-5">
          <CardHeader className="px-5 pb-0">
            <CardTitle className="text-base flex items-center gap-2">
              <Activity className="size-4 text-primary" />
              Quick Actions
            </CardTitle>
          </CardHeader>
          <CardContent className="px-5 grid grid-cols-2 gap-2.5">
            {[
              {
                label: "UPI Queue",
                count: stats.pendingPayments,
                icon: CreditCard,
                tab: "payments" as const,
                filter: "PENDING",
                tone: stats.pendingPayments > 0 ? "amber" : "emerald",
              },
              {
                label: "Expiring Soon",
                count: stats.expiringSubscriptions,
                icon: Clock,
                tab: "subscriptions" as const,
                filter: "ACTIVE",
                tone: stats.expiringSubscriptions > 0 ? "amber" : "slate",
              },
              {
                label: "Open Tickets",
                count: stats.openTickets,
                icon: LifeBuoy,
                tab: "support" as const,
                filter: "",
                tone: stats.openTickets > 0 ? "amber" : "emerald",
              },
              {
                label: "24h Errors",
                count: stats.recentErrors24h,
                icon: AlertTriangle,
                tab: "audit" as const,
                filter: "",
                tone: stats.recentErrors24h > 0 ? "rose" : "emerald",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.tab, item.filter)}
                  className="group flex flex-col justify-between rounded-xl border bg-muted/30 p-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card hover:shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <Icon className="size-4 text-muted-foreground group-hover:text-primary transition-colors" />
                    <ArrowUpRight className="size-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                  </div>
                  <div className="mt-3">
                    <p className="text-2xl font-bold tabular-nums">{item.count}</p>
                    <p className="text-xs font-medium text-muted-foreground">{item.label}</p>
                  </div>
                </button>
              );
            })}
          </CardContent>
        </Card>

        {/* Recent Checkouts & Gyms */}
        <Card className="lg:col-span-7 gap-3 py-5">
          <CardHeader className="px-5 pb-0">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="size-4 text-primary" />
                Recent Checkouts &amp; Gyms
              </CardTitle>
              <button
                type="button"
                onClick={() => onNavigate("payments")}
                className="text-xs font-semibold text-primary hover:underline"
              >
                View orders
              </button>
            </div>
          </CardHeader>
          <CardContent className="px-5 space-y-4">
            {insights?.recentOrders && insights.recentOrders.length > 0 ? (
              <div className="divide-y rounded-xl border">
                {insights.recentOrders.slice(0, 4).map((o) => (
                  <div
                    key={o.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`size-2 shrink-0 rounded-full ${getStatusDotClasses(o.status)}`} />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{o.accountName}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {o.planName} · {formatRelativeTime(o.createdAt)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-bold tabular-nums">
                        ₹{o.expectedAmountInr.toLocaleString("en-IN")}
                      </span>
                      <Badge variant="outline" className={`text-[10px] ${getStatusPillClasses(o.status)}`}>
                        {o.status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
                No checkout orders recorded yet.
              </p>
            )}

            {insights?.recentGyms && insights.recentGyms.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {insights.recentGyms.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onNavigate("gyms")}
                    className="inline-flex items-center gap-2 rounded-full border bg-muted/40 px-3 py-1 text-xs transition-colors hover:border-primary/40 hover:bg-card"
                  >
                    <span className={`size-1.5 rounded-full ${getStatusDotClasses(g.status)}`} />
                    <span className="font-medium">{g.name}</span>
                    <span className="text-muted-foreground tabular-nums">{g.memberCount}m</span>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
