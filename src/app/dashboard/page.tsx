import { MenuFeatureVisible } from "@/components/dashboard/gym-menu-provider";
import { todayIST } from "@/lib/date-only";
import { prisma } from "@/lib/prisma";
import { formatCurrency, formatDate, getDaysUntil } from "@/lib/utils";
import { MemberStatus, PaymentStatus, PaymentMethod, Prisma } from "@prisma/client";
import Link from "next/link";
import { unstable_cache } from "next/cache";
import { cookies } from "next/headers";
import { auth } from "@/lib/auth";
import { GYM_COOKIE_NAME } from "@/lib/gym-constants";
import { resolveGymIdForUser } from "@/lib/gym-scope";
import {
  Users,
  TrendingUp,
  Calendar,
  AlertCircle,
  UserX,
  DollarSign,
  RefreshCw,
  BarChart3,
  ChevronDown,
} from "lucide-react";
import { CollectionDashboard } from "@/components/dashboard/collection-dashboard";
import { CashflowWidgets } from "@/components/dashboard/cashflow-widgets";
import { LeadsFollowUpPanel } from "@/components/leads/LeadsFollowUpPanel";
import { DashboardPageHeader } from "@/components/dashboard/dashboard-page-header";
import { RefreshableRupee } from "@/components/dashboard/refreshable-rupee";
import { StatCard } from "@/components/dashboard/stat-card";
import { RefreshButton } from "@/components/ui/refresh-button";
import { revalidateDashboard } from "@/app/actions";
import { excludeTestUsers } from "@/lib/test-users";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { countActiveMembers } from "@/lib/queries/member-status";
import { resolveAccountIdForUser } from "@/lib/account-scope";
import { getWorkspaceTrialAndChecklist } from "@/lib/saas/onboarding";
import { TrialBannerAndChecklist } from "@/components/saas/TrialBannerAndChecklist";
import {
  ensureWorkspaceSampleDataIfEmpty,
  isWorkspaceSampleDataActive,
} from "@/lib/demo/workspace-sample-data";
import { SampleDataBanner } from "@/components/dashboard/SampleDataBanner";

async function getDashboardStatsUncached(gymId: string) {
  const today = todayIST();
  
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const sevenDaysFromNow = new Date(today);
  sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);

  const memberScope = { gymId, ...excludeTestUsers };

  // Total members (all statuses, excluding test users)
  const totalMembers = await prisma.member.count({
    where: memberScope,
  });

  // Active members - those with VALID memberships (endDate >= today)
  // BUSINESS RULE: Status is derived from membership validity, not status field
  const activeMembers = await countActiveMembers(prisma, memberScope);

  // Today's collections
  const todayPayments = await prisma.payment.aggregate({
    where: {
      gymId,
      status: PaymentStatus.COMPLETED,
      receivedAt: {
        gte: today,
        lt: tomorrow,
      },
    },
    _sum: {
      amount: true,
    },
  });

  // Expiring this week (excluding test users)
  const expiringThisWeek = await prisma.membership.count({
    where: {
      gymId,
      endDate: {
        gte: today,
        lt: sevenDaysFromNow,
      },
      Member: {
        status: MemberStatus.ACTIVE,
        ...memberScope,
      },
    },
  });

  // Today's renewals (excluding test users)
  const todayRenewals = await prisma.membership.findMany({
    where: {
      gymId,
      endDate: {
        gte: today,
        lt: tomorrow,
      },
      Member: {
        status: MemberStatus.ACTIVE,
        ...memberScope,
      },
    },
    include: {
      Member: true,
      Plan: true,
    },
    orderBy: {
      Member: {
        name: 'asc',
      },
    },
  });

  // Recent payments
  const recentPayments = await prisma.payment.findMany({
    where: { gymId },
    take: 5,
    orderBy: {
      receivedAt: 'desc',
    },
    include: {
      Member: true,
      User: true,
    },
  });

  // Payment statistics
  const paymentStats = await prisma.payment.aggregate({
    where: { gymId, status: PaymentStatus.COMPLETED },
    _sum: {
      amount: true,
    },
    _count: {
      id: true,
    },
    _avg: {
      amount: true,
    },
  });

  // Get status breakdown
  const statusBreakdown = await prisma.payment.groupBy({
    where: { gymId },
    by: ["status"],
    _sum: {
      amount: true,
    },
    _count: {
      id: true,
    },
  });

  // Get method breakdown
  const methodBreakdown = await prisma.payment.groupBy({
    where: { gymId },
    by: ["method"],
    _sum: {
      amount: true,
    },
    _count: {
      id: true,
    },
  });

  // Aggregate inside PostgreSQL instead of loading every historical payment into a serverless function.
  const yearly = await prisma.$queryRaw<Array<{ year: string; total: Prisma.Decimal; count: bigint }>>`
    SELECT EXTRACT(YEAR FROM "receivedAt")::text AS year, SUM(amount) AS total, COUNT(*) AS count
    FROM "Payment" WHERE "gymId" = ${gymId}::uuid AND status = 'COMPLETED'
    GROUP BY EXTRACT(YEAR FROM "receivedAt") ORDER BY year`;
  const collectionByYear: Record<string, { total: number; count: number }> = Object.fromEntries(
    yearly.map((row) => [row.year, { total: Number(row.total), count: Number(row.count) }]),
  );

  // Get total collection from 2023 to today (only COMPLETED payments)
  const startOf2023 = new Date("2023-01-01T00:00:00.000Z");
  const todayEnd = new Date(today.getTime() + 86400000 - 1);

  const totalFrom2023 = await prisma.payment.aggregate({
    where: {
      gymId,
      status: PaymentStatus.COMPLETED,
      receivedAt: {
        gte: startOf2023,
        lte: todayEnd,
      },
    },
    _sum: {
      amount: true,
    },
    _count: {
      id: true,
    },
  });

  return {
    totalMembers,
    activeMembers,
    todayCollection: todayPayments._sum.amount || 0,
    expiringThisWeek,
    todayRenewals,
    recentPayments,
    paymentStats: {
      total: paymentStats._sum.amount || 0,
      count: paymentStats._count.id || 0,
      average: paymentStats._avg.amount || 0,
      statusBreakdown,
      methodBreakdown,
      collectionByYear,
      totalFrom2023: {
        total: totalFrom2023._sum.amount || 0,
        count: totalFrom2023._count.id || 0,
      },
    },
  };
}

export default async function DashboardPage() {
  const session = await auth();
  const cookieStore = await cookies();
  const gymId = session
    ? await resolveGymIdForUser(
        session.user.id,
        cookieStore.get(GYM_COOKIE_NAME)?.value ?? null
      )
    : null;

  if (!gymId) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <CardHeader>
          <CardTitle>Pick a workspace</CardTitle>
          <CardDescription>
            Choose a gym from the workspace switcher in the header to see its dashboard.
            If you have not created one yet, set up your first workspace in under a minute.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap justify-center gap-2">
          <Button asChild>
            <Link href="/onboarding">Create a workspace</Link>
          </Button>
          <Button variant="outline" asChild className="bg-background">
            <Link href="/dashboard/workspace">Workspace settings</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  await ensureWorkspaceSampleDataIfEmpty(gymId, session?.user?.id).catch(() => false);
  const sampleDataActive = await isWorkspaceSampleDataActive(gymId).catch(() => false);

  const getDashboardStats = unstable_cache(
    () => getDashboardStatsUncached(gymId),
    ["dashboard-stats", gymId],
    { revalidate: 60, tags: ["dashboard", `dashboard-gym-${gymId}`] }
  );

  const stats = await getDashboardStats();
  const accountId = session ? await resolveAccountIdForUser(session.user.id, null) : null;
  const trialAndChecklist = accountId
    ? await getWorkspaceTrialAndChecklist(accountId).catch(() => null)
    : null;

  const firstName = session?.user?.name?.trim().split(/\s+/)[0] ?? null;

  return (
    <div className="space-y-6">
      <SampleDataBanner initialActive={sampleDataActive} />
      {trialAndChecklist && (
        <TrialBannerAndChecklist
          entitlement={trialAndChecklist.entitlement}
          checklist={trialAndChecklist.checklist}
          completedCount={trialAndChecklist.completedCount}
          totalCount={trialAndChecklist.totalCount}
        />
      )}
      <DashboardPageHeader
        title={firstName ? `Welcome back, ${firstName}` : "Dashboard"}
        description="Here is everything happening at your gym today."
        actions={<RefreshButton onRefresh={revalidateDashboard} />}
      />

      <div className="flex flex-wrap gap-2">
        <MenuFeatureVisible feature="payments"><Button asChild className="shadow-sm">
          <Link href="/dashboard/payments">
            <DollarSign className="h-4 w-4" />
            Add payment
          </Link>
        </Button></MenuFeatureVisible>
        <MenuFeatureVisible feature="members"><Button variant="outline" asChild className="bg-background shadow-sm">
          <Link href="/dashboard/members/new">
            <Users className="h-4 w-4" />
            New member
          </Link>
        </Button></MenuFeatureVisible>
        <MenuFeatureVisible feature="renewals"><Button variant="outline" asChild className="bg-background shadow-sm">
          <Link href="/dashboard/renewals">
            <Calendar className="h-4 w-4" />
            Renewals
          </Link>
        </Button></MenuFeatureVisible>
      </div>

      <div className="grid min-w-0 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <MenuFeatureVisible feature="members"><StatCard
          title="Total Members"
          value={stats.totalMembers.toString()}
          icon={Users}
          variant="default"
        /></MenuFeatureVisible>
        <MenuFeatureVisible feature="members"><StatCard
          title="Active Members"
          value={stats.activeMembers.toString()}
          icon={Users}
          variant="success"
        /></MenuFeatureVisible>
        <MenuFeatureVisible feature="payments"><StatCard
          title="Today's Collection"
          value={Number(stats.todayCollection) === 0 ? "None yet today" : formatCurrency(Number(stats.todayCollection))}
          icon={TrendingUp}
          variant={Number(stats.todayCollection) > 0 ? "success" : "default"}
        /></MenuFeatureVisible>
        <MenuFeatureVisible feature="renewals"><StatCard
          title="Expiring Soon"
          value={stats.expiringThisWeek.toString()}
          icon={Calendar}
          variant={stats.expiringThisWeek > 10 ? "warning" : "default"}
        /></MenuFeatureVisible>
      </div>

      <MenuFeatureVisible feature="analytics"><details className="group rounded-2xl border border-border bg-card shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-[14px] font-semibold text-foreground [&::-webkit-details-marker]:hidden">
          <span className="flex flex-wrap items-center gap-2">
            <BarChart3 className="h-4 w-4 text-primary" aria-hidden="true" />
            Advanced insights
            <span className="text-[12px] font-normal text-muted-foreground">
              cashflow, payment breakdowns and collection history
            </span>
          </span>
          <ChevronDown
            className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300 group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="space-y-6 border-t border-border p-4 md:p-5">

      <CashflowWidgets compact />

      {/* Payment Statistics */}
      <div className="space-y-6">
        {/* Total Collection */}
        {stats.paymentStats?.totalFrom2023 && (
          <Card className="bg-emerald-600 dark:bg-emerald-700 text-white border border-emerald-500/30 shadow-lg hover:shadow-xl transition-shadow">
            <CardContent className="pt-6 pb-6">
              <div className="flex items-center justify-between">
                <div className="space-y-2">
                  <p className="text-sm font-medium opacity-90">Total Collection (2023 - Today)</p>
                  <p className="text-4xl font-bold tracking-tight">
                    {formatCurrency(Number(stats.paymentStats.totalFrom2023.total))}
                  </p>
                  <p className="text-sm opacity-90">
                    {stats.paymentStats.totalFrom2023.count.toLocaleString('en-IN')} payments
                  </p>
                </div>
                <div className="h-16 w-16 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center">
                  <RefreshableRupee />
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Payment Stats */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Card className="hover:shadow-md transition-shadow">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-muted-foreground">Total Collection</p>
                  <p className="text-2xl font-bold">{formatCurrency(Number(stats.paymentStats.total))}</p>
                </div>
                <div className="h-12 w-12 rounded-full bg-emerald-100 dark:bg-emerald-950 flex items-center justify-center">
                  <DollarSign className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                </div>
              </div>
            </CardContent>
          </Card>
          
          <Card className="hover:shadow-md transition-shadow">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-muted-foreground">Total Payments</p>
                  <p className="text-2xl font-bold">{stats.paymentStats.count.toLocaleString('en-IN')}</p>
                </div>
                <div className="h-12 w-12 rounded-full bg-purple-100 dark:bg-purple-950 flex items-center justify-center">
                  <Users className="h-6 w-6 text-purple-600 dark:text-purple-400" />
                </div>
              </div>
            </CardContent>
          </Card>
          
          <Card className="hover:shadow-md transition-shadow">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-muted-foreground">Average Payment</p>
                  <p className="text-2xl font-bold">{formatCurrency(Number(stats.paymentStats.average))}</p>
                </div>
                <div className="h-12 w-12 rounded-full bg-cyan-100 dark:bg-cyan-950 flex items-center justify-center">
                  <TrendingUp className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
                </div>
              </div>
            </CardContent>
          </Card>
          
          <Card className="hover:shadow-md transition-shadow">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-muted-foreground">Completed</p>
                  <p className="text-2xl font-bold">{(stats.paymentStats.statusBreakdown.find((s) => s.status === "COMPLETED")?._count.id || 0).toString()}</p>
                </div>
                <div className="h-12 w-12 rounded-full bg-green-100 dark:bg-green-950 flex items-center justify-center">
                  <Calendar className="h-6 w-6 text-green-600 dark:text-green-400" />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Collection by Year */}
        {stats.paymentStats?.collectionByYear && Object.keys(stats.paymentStats.collectionByYear).length > 0 && (
          <Card className="shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg font-semibold">Collection by Year</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {Object.entries(stats.paymentStats.collectionByYear)
                  .sort(([yearA], [yearB]) => parseInt(yearB) - parseInt(yearA))
                  .map(([year, data]) => (
                    <div
                      key={year}
                      className="rounded-xl border border-border bg-card p-4 hover:shadow-md hover:border-primary/50 transition-all"
                    >
                      <div className="flex items-center justify-between mb-3">
                        <span className="text-lg font-bold text-primary">{year}</span>
                        <Badge variant="secondary" className="font-semibold">{data.count}</Badge>
                      </div>
                      <p className="text-2xl font-bold tracking-tight">
                        {formatCurrency(data.total)}
                      </p>
                    </div>
                  ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Status & Method Breakdown */}
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg font-semibold">Status Breakdown</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {stats.paymentStats.statusBreakdown.map((item) => {
                  const getStatusVariant = (status: PaymentStatus): "default" | "secondary" | "destructive" | "outline" => {
                    const variants = {
                      COMPLETED: "default" as const,
                      PENDING: "secondary" as const,
                      FAILED: "destructive" as const,
                      REFUNDED: "outline" as const,
                    };
                    return variants[status] || "default";
                  };
                  return (
                    <div key={item.status} className="flex items-center justify-between p-4 rounded-xl border border-border bg-card hover:shadow-md hover:border-primary/30 transition-all">
                      <Badge variant={getStatusVariant(item.status)} className="text-xs font-semibold px-3 py-1">
                        {item.status}
                      </Badge>
                      <div className="flex items-center gap-6">
                        <div className="text-right">
                          <div className="text-xs text-muted-foreground">Count</div>
                          <div className="text-sm font-bold">{item._count.id}</div>
                        </div>
                        <div className="text-right min-w-[100px]">
                          <div className="text-xs text-muted-foreground">Amount</div>
                          <div className="text-sm font-bold">{formatCurrency(Number(item._sum.amount || 0))}</div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
          <Card className="shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg font-semibold">Method Breakdown</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {stats.paymentStats.methodBreakdown.map((item) => (
                  <div key={item.method} className="flex items-center justify-between p-4 rounded-xl border border-border bg-card hover:shadow-md hover:border-primary/30 transition-all">
                    <Badge variant="secondary" className="text-xs font-semibold px-3 py-1">
                      {item.method}
                    </Badge>
                    <div className="flex items-center gap-6">
                      <div className="text-right">
                        <div className="text-xs text-muted-foreground">Count</div>
                        <div className="text-sm font-bold">{item._count.id}</div>
                      </div>
                      <div className="text-right min-w-[100px]">
                        <div className="text-xs text-muted-foreground">Amount</div>
                        <div className="text-sm font-bold">{formatCurrency(Number(item._sum.amount || 0))}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <CollectionDashboard />

      <MenuFeatureVisible feature="leads"><LeadsFollowUpPanel compact /></MenuFeatureVisible>
        </div>
      </details></MenuFeatureVisible>

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
      {/* Today's Renewals */}
      <MenuFeatureVisible feature="renewals">      <Card className="shadow-sm">
        <CardHeader className="pb-3 border-b">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg font-semibold">Today&apos;s Renewals</CardTitle>
            <Badge variant="secondary" className="text-sm font-semibold">{stats.todayRenewals.length}</Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            {stats.todayRenewals.length > 0 ? (
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-muted/30">
                  <tr>
                    <th className="px-6 py-4 text-left text-xs font-bold text-muted-foreground uppercase tracking-wider">
                      Member
                    </th>
                    <th className="px-6 py-4 text-left text-xs font-bold text-muted-foreground uppercase tracking-wider hidden sm:table-cell">
                      Phone
                    </th>
                    <th className="px-6 py-4 text-left text-xs font-bold text-muted-foreground uppercase tracking-wider">
                      Plan
                    </th>
                    <th className="px-6 py-4 text-left text-xs font-bold text-muted-foreground uppercase tracking-wider">
                      Expiry
                    </th>
                    <th className="px-6 py-4 text-left text-xs font-bold text-muted-foreground uppercase tracking-wider">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-card">
                  {stats.todayRenewals.map((membership) => (
                    <tr key={membership.id} className="hover:bg-muted/30 transition-colors">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-sm font-semibold">
                          {membership.Member.name}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap hidden sm:table-cell">
                        <div className="text-sm text-muted-foreground">
                          {membership.Member.phone}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-sm">
                          {membership.Plan.name}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-sm">
                          {formatDate(membership.endDate)}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-sm">
                        <Link
                          href={`/dashboard/members/${membership.memberId}`}
                          className="text-primary hover:underline font-semibold"
                        >
                          View
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="px-4 py-8 text-center text-muted-foreground text-sm">
                No renewals due today
              </div>
            )}
          </div>
        </CardContent>
      </Card></MenuFeatureVisible>

      {/* Recent Payments */}
      <MenuFeatureVisible feature="payments">      <Card>
        <CardHeader>
          <CardTitle>Recent Payments</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            {stats.recentPayments.length > 0 ? (
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase">
                      Member
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase">
                      Amount
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase">
                      Method
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase">
                      Date
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase hidden md:table-cell">
                      Received By
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {stats.recentPayments.map((payment) => (
                    <tr key={payment.id} className="hover:bg-muted/50 transition-colors">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-sm font-semibold">
                          {payment.Member.name}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-sm font-bold">
                          {formatCurrency(Number(payment.amount))}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge variant="secondary">
                          {payment.method}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-sm text-muted-foreground">
                        {formatDate(payment.receivedAt)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-sm text-muted-foreground hidden md:table-cell">
                        {payment.User.name}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="px-4 py-8 text-center text-muted-foreground text-sm">
                No payments recorded yet
              </div>
            )}
          </div>
        </CardContent>
      </Card></MenuFeatureVisible>
      </div>
    </div>
  );
}
