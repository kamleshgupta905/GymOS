import Link from "next/link";
import { cookies } from "next/headers";
import { unstable_cache } from "next/cache";
import {
  ArrowRight,
  CalendarClock,
  ClipboardCheck,
  CreditCard,
  QrCode,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { GYM_COOKIE_NAME } from "@/lib/gym-constants";
import { resolveGymIdForUser } from "@/lib/gym-scope";
import { resolveAccountIdForUser } from "@/lib/account-scope";
import {
  addDaysIST,
  timestampBoundsForISTDate,
  todayIST,
} from "@/lib/date-only";
import { formatCurrency, formatDate } from "@/lib/utils";
import { countActiveMembers } from "@/lib/queries/member-status";
import { excludeTestUsers } from "@/lib/test-users";
import { getWorkspaceTrialAndChecklist } from "@/lib/saas/onboarding";
import { isWorkspaceSampleDataActive } from "@/lib/demo/workspace-sample-data";
import { MenuFeatureVisible } from "@/components/dashboard/gym-menu-provider";
import { DashboardPageHeader } from "@/components/dashboard/dashboard-page-header";
import { SampleDataBanner } from "@/components/dashboard/SampleDataBanner";
import { TrialBannerAndChecklist } from "@/components/saas/TrialBannerAndChecklist";
import { RefreshButton } from "@/components/ui/refresh-button";
import { Button } from "@/components/ui/button";
import { revalidateDashboard } from "@/app/actions";
import type { MenuFeature } from "@/lib/gym-menu";

async function getDailySummary(gymId: string, date: string) {
  const today = new Date(date);
  const { start, end } = timestampBoundsForISTDate(date);
  const members = { gymId, ...excludeTestUsers };
  const renewals = {
    ...members,
    nextRenewalDate: { gte: today, lt: addDaysIST(today, 7) },
    status: "ACTIVE" as const,
  };
  const [
    activeMembers,
    checkIns,
    collection,
    renewalCount,
    dueSoon,
    recentPayments,
  ] = await Promise.all([
    countActiveMembers(prisma, members),
    prisma.attendance.count({
      where: { gymId, checkIn: { gte: start, lt: end } },
    }),
    prisma.payment.aggregate({
      where: { gymId, status: "COMPLETED", receivedAt: today },
      _sum: { amount: true },
    }),
    prisma.member.count({ where: renewals }),
    prisma.member.findMany({
      where: renewals,
      select: { id: true, name: true, nextRenewalDate: true },
      orderBy: [{ nextRenewalDate: "asc" }, { id: "asc" }],
      take: 4,
    }),
    prisma.payment.findMany({
      where: { gymId, status: "COMPLETED" },
      select: {
        id: true,
        amount: true,
        receivedAt: true,
        Member: { select: { name: true } },
      },
      orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take: 4,
    }),
  ]);
  return {
    activeMembers,
    checkIns,
    collection: Number(collection._sum.amount ?? 0),
    renewalCount,
    dueSoon,
    recentPayments,
  };
}

const shortcuts = [
  {
    label: "New member",
    feature: "members",
    href: "/dashboard/members/new",
    icon: UserPlus,
  },
  {
    label: "Record fees",
    feature: "payments",
    href: "/dashboard/payments?entry=1",
    icon: CreditCard,
  },
  {
    label: "Attendance QR",
    feature: "attendance",
    href: "/dashboard/attendance#gym-qr",
    icon: QrCode,
  },
] satisfies Array<{
  label: string;
  feature: MenuFeature;
  href: string;
  icon: typeof Users;
}>;

export default async function DashboardPage() {
  const session = await auth();
  const cookieStore = await cookies();
  const gymId = session
    ? await resolveGymIdForUser(
        session.user.id,
        cookieStore.get(GYM_COOKIE_NAME)?.value,
      )
    : null;
  if (!gymId || !session) {
    return (
      <section className="grid justify-items-start gap-3 rounded-xl border bg-card p-5">
        <h1 className="text-xl font-semibold">Choose a gym</h1>
        <Button asChild>
          <Link href="/onboarding">Set up a gym</Link>
        </Button>
      </section>
    );
  }

  const date = todayIST().toISOString().slice(0, 10);
  const getSummary = unstable_cache(
    () => getDailySummary(gymId, date),
    ["daily-home-v2", gymId, date],
    { revalidate: 30, tags: ["dashboard", `dashboard-gym-${gymId}`] },
  );
  const [summary, sampleDataActive, setup] = await Promise.all([
    getSummary(),
    isWorkspaceSampleDataActive(gymId).catch(() => false),
    resolveAccountIdForUser(session.user.id, null)
      .then((id) =>
        id
          ? getWorkspaceTrialAndChecklist(id, undefined, {
              isSuperAdmin: session.user.isSuperAdmin === true,
            })
          : null,
      )
      .catch(() => null),
  ]);
  const firstName = session.user.name?.trim().split(/\s+/)[0];
  const metrics = [
    {
      label: "Active members",
      value: summary.activeMembers.toLocaleString("en-IN"),
      feature: "members",
      href: "/dashboard/members",
      icon: Users,
    },
    {
      label: "Today’s check-ins",
      value: summary.checkIns.toLocaleString("en-IN"),
      feature: "attendance",
      href: "/dashboard/attendance",
      icon: ClipboardCheck,
    },
    {
      label: "Today’s collection",
      value: formatCurrency(summary.collection),
      feature: "payments",
      href: "/dashboard/payments",
      icon: Wallet,
    },
    {
      label: "Renewals · 7 days",
      value: summary.renewalCount.toLocaleString("en-IN"),
      feature: "renewals",
      href: "/dashboard/renewals",
      icon: CalendarClock,
    },
  ] as const;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 motion-safe:animate-[dashboard-enter_180ms_ease-out]">
      <DashboardPageHeader
        title={firstName ? `Welcome back, ${firstName}` : "Dashboard"}
        description={new Intl.DateTimeFormat("en-IN", {
          weekday: "long",
          day: "numeric",
          month: "long",
          timeZone: "Asia/Kolkata",
        }).format(new Date(date))}
        actions={<RefreshButton onRefresh={revalidateDashboard} compact />}
      />
      {setup && (
        <TrialBannerAndChecklist
          entitlement={setup.entitlement}
          checklist={setup.checklist}
          isSuperAdmin={session.user.isSuperAdmin === true}
        />
      )}
      <SampleDataBanner initialActive={sampleDataActive} />

      <div
        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        aria-label="Gym at a glance"
      >
        {metrics.map(({ feature, label, value, href, icon: Icon }) => (
          <MenuFeatureVisible key={feature} feature={feature}>
            <Link
              href={href}
              className="rounded-xl border bg-card p-3 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-primary/5 hover:shadow-sm sm:p-4"
            >
              <div className="flex items-center gap-2">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <span className="text-xs font-medium text-muted-foreground">
                  {label}
                </span>
              </div>
              <p className="mt-2 break-words text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
                {value}
              </p>
            </Link>
          </MenuFeatureVisible>
        ))}
      </div>

      {(!setup || setup.entitlement.canMutateWorkspace) && (
        <div className="grid grid-cols-3 gap-2">
          {shortcuts.map(({ feature, label, href, icon: Icon }) => (
            <MenuFeatureVisible key={feature} feature={feature}>
              <Button
                asChild
                variant={feature === "members" ? "default" : "outline"}
                className="h-auto min-h-11 flex-col whitespace-normal px-1.5 py-2 text-center text-xs motion-safe:active:scale-[0.98] sm:flex-row sm:text-sm"
              >
                <Link href={href}>
                  <Icon className="size-4" aria-hidden="true" />
                  {label}
                </Link>
              </Button>
            </MenuFeatureVisible>
          ))}
        </div>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-2">
        <MenuFeatureVisible feature="renewals">
          <section
            className="rounded-xl border bg-card"
            aria-labelledby="home-renewals"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3">
              <h2 id="home-renewals" className="text-sm font-semibold">
                Upcoming renewals
              </h2>
              <Link
                href="/dashboard/renewals"
                className="flex items-center gap-1 text-xs font-medium text-primary"
                aria-label="View all renewals"
              >
                View all <ArrowRight className="size-3" aria-hidden="true" />
              </Link>
            </div>
            {summary.dueSoon.length ? (
              <ul className="divide-y border-t">
                {summary.dueSoon.map((member) => (
                  <li key={member.id}>
                    <Link
                      href={`/dashboard/members/${member.id}`}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-muted"
                    >
                      <span className="truncate font-medium">
                        {member.name}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {member.nextRenewalDate &&
                          formatDate(member.nextRenewalDate)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="border-t px-4 py-3 text-sm text-muted-foreground">
                No renewals due in the next 7 days.
              </p>
            )}
          </section>
        </MenuFeatureVisible>
        <MenuFeatureVisible feature="payments">
          <section
            className="rounded-xl border bg-card"
            aria-labelledby="home-payments"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3">
              <h2 id="home-payments" className="text-sm font-semibold">
                Recent payments
              </h2>
              <Link
                href="/dashboard/payments"
                className="flex items-center gap-1 text-xs font-medium text-primary"
                aria-label="View all payments"
              >
                View all <ArrowRight className="size-3" aria-hidden="true" />
              </Link>
            </div>
            {summary.recentPayments.length ? (
              <ul className="divide-y border-t">
                {summary.recentPayments.map((payment) => (
                  <li
                    key={payment.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
                  >
                    <span className="truncate font-medium">
                      {payment.Member.name}
                    </span>
                    <span className="shrink-0 text-right font-medium tabular-nums">
                      {formatCurrency(Number(payment.amount))}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {formatDate(payment.receivedAt)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="border-t px-4 py-3 text-sm text-muted-foreground">
                No payments recorded yet.
              </p>
            )}
          </section>
        </MenuFeatureVisible>
      </div>
    </div>
  );
}
