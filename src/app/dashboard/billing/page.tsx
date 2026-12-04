import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { resolveAccountIdForUser } from "@/lib/account-scope";
import {
  getAccountSubscriptionOverview,
  getPublicCommercialPlans,
} from "@/lib/saas/subscriptions";
import { listSupportTicketsForAccount } from "@/lib/saas/support";
import { prisma } from "@/lib/prisma";
import {
  OwnerBillingConsole,
  type SupportTicketItem,
} from "@/components/saas/OwnerBillingConsole";

export const dynamic = "force-dynamic";

export default async function DashboardBillingPage({
  searchParams,
}: {
  searchParams?: Promise<{ plan?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login");
  }

  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const requestedPlanSlug =
    typeof resolvedSearchParams?.plan === "string"
      ? resolvedSearchParams.plan.trim()
      : undefined;

  const accountId = await resolveAccountIdForUser(session.user.id, null);
  if (!accountId) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        No SaaS workspace account is linked to your user yet.
      </div>
    );
  }

  const [account, overview, plans, rawTickets, membership] = await Promise.all([
    prisma.account.findUnique({
      where: { id: accountId },
      select: { name: true },
    }),
    getAccountSubscriptionOverview(accountId, undefined, {
      isSuperAdmin: session.user.isSuperAdmin === true,
    }),
    getPublicCommercialPlans(),
    listSupportTicketsForAccount({ accountId }),
    prisma.accountMembership.findFirst({
      where: { accountId, userId: session.user.id, isActive: true },
      select: { role: true },
    }),
  ]);

  if (!overview) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        Workspace billing profile not found.
      </div>
    );
  }

  const tickets: SupportTicketItem[] = rawTickets.map((t) => ({
    id: t.id,
    subject: t.subject,
    message: t.message,
    status: t.status,
    priority: t.priority,
    adminNotes: t.adminNotes ?? null,
    createdAt: t.createdAt.toISOString(),
    resolvedAt: t.resolvedAt ? t.resolvedAt.toISOString() : null,
  }));

  const canManageBilling =
    session.user.isSuperAdmin === true || membership?.role === "OWNER";

  return (
    <OwnerBillingConsole
      accountName={account?.name ?? "GymOS Workspace"}
      initialOverview={overview}
      initialPlans={plans}
      initialTickets={tickets}
      canManageBilling={canManageBilling}
      isSuperAdmin={session.user.isSuperAdmin === true}
      initialSelectedPlanSlug={requestedPlanSlug}
    />
  );
}
