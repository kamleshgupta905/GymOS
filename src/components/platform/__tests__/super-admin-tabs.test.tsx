import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SuperAdminAuditTab,
  SuperAdminGymsTab,
  SuperAdminOwnersTab,
  SuperAdminSubscriptionsTab,
  SuperAdminSupportTab,
} from "@/components/platform/SuperAdminDirectoryTabs";
import { SuperAdminPlansTab } from "@/components/platform/SuperAdminPlansTab";
import { SuperAdminConsole } from "@/components/platform/SuperAdminConsole";

describe("SuperAdmin tab components null & cross-tab resilience", () => {
  const noopAsync = async () => {};
  const noop = () => {};

  const gymRow: Record<string, unknown> = {
    id: "gym_1",
    name: "ABC Gym",
    slug: "abc",
    email: null,
    phone: null,
    isDemo: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    memberCount: 0,
    account: {
      id: "acc_1",
      name: "ABC",
      status: "ACTIVE",
      trialExpiresAt: null,
      activePlan: {
        id: "plan_1",
        slug: "growth-yearly",
        name: "Growth Yearly",
        priceInr: 19999,
        subscriptionId: "sub_1",
        subscriptionStatus: "ACTIVE",
        currentPeriodEnd: "2027-12-11T00:00:00.000Z",
        isComplimentary: true,
      },
    },
  };

  it("does not throw when stale/mismatched tab rows lack nested account, user, or plan", () => {
    const malformedRows: Array<Record<string, unknown>> = [
      gymRow,
      { id: "only_id" },
      { id: "missing_plan", account: { id: "acc_1", name: "ABC", status: "ACTIVE" } },
      { id: "missing_user", account: { id: "acc_1", name: "ABC", status: "ACTIVE" } },
    ];

    expect(() =>
      renderToStaticMarkup(
        <SuperAdminGymsTab
          rows={malformedRows}
          onOpenGrantModal={noop}
          onAccountAction={noopAsync}
        />,
      ),
    ).not.toThrow();

    expect(() =>
      renderToStaticMarkup(
        <SuperAdminOwnersTab
          rows={malformedRows}
          onOpenGrantModal={noop}
          onAccountAction={noopAsync}
          onToggleUserActive={noopAsync}
        />,
      ),
    ).not.toThrow();

    expect(() =>
      renderToStaticMarkup(
        <SuperAdminSubscriptionsTab
          rows={malformedRows}
          actionReason=""
          onActionReasonChange={noop}
          onAccountAction={noopAsync}
          onOpenGrantModal={noop}
        />,
      ),
    ).not.toThrow();

    expect(() =>
      renderToStaticMarkup(
        <SuperAdminSupportTab rows={malformedRows} onUpdateTicket={noopAsync} />,
      ),
    ).not.toThrow();

    expect(() =>
      renderToStaticMarkup(
        <SuperAdminAuditTab rows={malformedRows} securityEvents={[]} />,
      ),
    ).not.toThrow();

    expect(() =>
      renderToStaticMarkup(
        <SuperAdminPlansTab
          rows={[{ id: "p1", priceInr: 999, billingCycleDays: 30, features: [], isActive: true }]}
          onCompleted={noopAsync}
          onFeedback={noop}
        />,
      ),
    ).not.toThrow();
  });

  it("renders valid Gym, Owner, and Subscription rows cleanly", () => {
    const gymsHtml = renderToStaticMarkup(
      <SuperAdminGymsTab
        rows={[gymRow]}
        onOpenGrantModal={noop}
        onAccountAction={noopAsync}
      />,
    );
    expect(gymsHtml).toContain("ABC Gym");
    expect(gymsHtml).toContain("Growth Yearly");

    const ownerHtml = renderToStaticMarkup(
      <SuperAdminOwnersTab
        rows={[
          {
            membershipId: "mem_1",
            role: "OWNER",
            membershipActive: true,
            createdAt: "2026-12-01T00:00:00.000Z",
            user: {
              id: "usr_1",
              name: "Deepanshu",
              email: "deepanshu52071@gmail.com",
              contactNumber: null,
              isActive: true,
              isSuperAdmin: false,
            },
            account: gymRow.account,
          },
        ]}
        onOpenGrantModal={noop}
        onAccountAction={noopAsync}
        onToggleUserActive={noopAsync}
      />,
    );
    expect(ownerHtml).toContain("Deepanshu");
    expect(ownerHtml).toContain("Growth Yearly");

    const subsHtml = renderToStaticMarkup(
      <SuperAdminSubscriptionsTab
        rows={[
          {
            id: "sub_1",
            status: "ACTIVE",
            isComplimentary: true,
            currentPeriodStart: "2026-12-11T00:00:00.000Z",
            currentPeriodEnd: "2027-12-11T00:00:00.000Z",
            createdAt: "2026-12-11T00:00:00.000Z",
            account: { id: "acc_1", name: "ABC", status: "ACTIVE", trialExpiresAt: null },
            plan: { id: "plan_1", slug: "growth-yearly", name: "Growth Yearly", priceInr: 19999 },
          },
        ]}
        actionReason=""
        onActionReasonChange={noop}
        onAccountAction={noopAsync}
        onOpenGrantModal={noop}
      />,
    );
    expect(subsHtml).toContain("ABC");
    expect(subsHtml).toContain("Growth Yearly");
  });

  it("renders SuperAdminConsole initial shell safely", () => {
    const html = renderToStaticMarkup(<SuperAdminConsole actorName="Kamlesh Gupta" />);
    expect(html).toContain("Platform Control");
    expect(html).toContain("Kamlesh Gupta");
  });
});
