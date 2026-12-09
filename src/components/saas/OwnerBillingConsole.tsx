"use client";

import { PaymentAvailabilityNotice, usePaymentAvailability } from "./payment-availability";

import * as React from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  ExternalLink,
  FileUp,
  LifeBuoy,
  Mail,
  MessageCircle,
  QrCode,
  Send,
  ShieldCheck,
  Users,
} from "lucide-react";
import type {
  AccountSubscriptionOverview,
  CommercialPlanDTO,
} from "@/lib/saas/subscriptions";
import {
  formatWorkspaceEntitlementLabel,
  resolveCommercialPlanFeatures,
} from "@/lib/saas/plan-features";
import { Button } from "@/components/ui/button";
import { YoupiLiveOrderCard } from "@/components/saas/YoupiLiveOrderCard";
import { YoupiSandboxOrderCard } from "@/components/saas/YoupiSandboxOrderCard";

export type SupportTicketItem = {
  id: string;
  subject: string;
  message: string;
  status: string;
  priority: string;
  adminNotes: string | null;
  createdAt: string;
  resolvedAt: string | null;
};
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type UpiOrderState =
  | null
  | {
      configured: false;
      code: string;
      message: string;
    }
  | {
      configured: true;
      orderReference: string;
      planName: string;
      amountInr: number;
      upiIntentUri: string;
      qrSvg: string;
      payeeName: string;
      payeeVpa: string;
      signedOrderToken: string;
    };

export function OwnerBillingConsole({
  accountName,
  initialOverview,
  initialPlans,
  initialTickets,
  canManageBilling,
  isSuperAdmin = false,
  initialSelectedPlanSlug,
}: {
  accountName: string;
  initialOverview: AccountSubscriptionOverview;
  initialPlans: CommercialPlanDTO[];
  initialTickets: SupportTicketItem[];
  canManageBilling: boolean;
  isSuperAdmin?: boolean;
  initialSelectedPlanSlug?: string;
}) {
  const paidPlans = initialPlans.filter(plan => plan.slug !== "trial-pass-48h" && plan.priceInr > 1);
  const monthlyPlans = React.useMemo(
    () => paidPlans.filter((plan) => plan.billingCycleDays < 300),
    [paidPlans],
  );
  const yearlyPlans = React.useMemo(
    () => paidPlans.filter((plan) => plan.billingCycleDays >= 300),
    [paidPlans],
  );
  const hasMonthlyPlans = monthlyPlans.length > 0;
  const hasYearlyPlans = yearlyPlans.length > 0;
  const resolvedDefaultSlug = [
    initialSelectedPlanSlug,
    initialOverview.pendingSubscription?.planSlug,
    initialOverview.currentSubscription?.planSlug,
    "growth-monthly",
  ].find(slug => paidPlans.some(plan => plan.slug === slug)) ?? paidPlans[0]?.slug ?? "";

  const defaultIsYearly = yearlyPlans.some((p) => p.slug === resolvedDefaultSlug);
  const [billingCycle, setBillingCycle] = React.useState<"monthly" | "yearly">(
    defaultIsYearly && hasYearlyPlans ? "yearly" : "monthly",
  );

  const visiblePlans = React.useMemo(() => {
    if (billingCycle === "yearly" && hasYearlyPlans) return yearlyPlans;
    if (billingCycle === "monthly" && hasMonthlyPlans) return monthlyPlans;
    return paidPlans;
  }, [billingCycle, hasYearlyPlans, hasMonthlyPlans, yearlyPlans, monthlyPlans, paidPlans]);

  const [overview, setOverview] = React.useState(initialOverview);
  const paymentAvailability = usePaymentAvailability();
  const upiAvailable = paymentAvailability.data?.available === true && !paymentAvailability.error;
  const [tickets, setTickets] = React.useState(initialTickets);
  const [selectedPlanSlug, setSelectedPlanSlug] = React.useState(resolvedDefaultSlug);
  const selectedPlanObj = React.useMemo(
    () => paidPlans.find((plan) => plan.slug === selectedPlanSlug) ?? null,
    [paidPlans, selectedPlanSlug],
  );
  const [manualUtrExpanded, setManualUtrExpanded] = React.useState(false);

  function handleCycleChange(nextCycle: "monthly" | "yearly") {
    setBillingCycle(nextCycle);
    const targetList = nextCycle === "yearly" ? yearlyPlans : monthlyPlans;
    if (targetList.length === 0) return;
    const tierPrefix = selectedPlanSlug.split("-")[0];
    const matchedTier = targetList.find((p) => p.slug.startsWith(`${tierPrefix}-`)) ?? targetList[0];
    if (matchedTier) {
      setSelectedPlanSlug(matchedTier.slug);
    }
  }
  const [order, setOrder] = React.useState<UpiOrderState>(null);
  const [utrNumber, setUtrNumber] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [proofStorageKey, setProofStorageKey] = React.useState<string | null>(null);
  const [proofFileName, setProofFileName] = React.useState<string | null>(null);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Support ticket state
  const [ticketSubject, setTicketSubject] = React.useState("");
  const [ticketMessage, setTicketMessage] = React.useState("");
  const [ticketPriority, setTicketPriority] = React.useState<"LOW" | "MEDIUM" | "HIGH">("MEDIUM");

  async function refreshOverview() {
    const [subRes, supRes] = await Promise.all([
      fetch("/api/saas/subscription", { cache: "no-store" }),
      fetch("/api/saas/support", { cache: "no-store" }),
    ]);
    if (subRes.ok) {
      const data = await subRes.json();
      if (data.entitlement) {
        setOverview({
          entitlement: data.entitlement,
          usage: data.usage,
          currentSubscription: data.currentSubscription,
          pendingSubscription: data.pendingSubscription,
          history: data.history ?? [],
          payments: data.payments ?? [],
        });
      }
    }
    if (supRes.ok) {
      const data = await supRes.json();
      if (Array.isArray(data.tickets)) {
        setTickets(data.tickets);
      }
    }
  }

  const [liveCheckoutSession, setLiveCheckoutSession] = React.useState<{
    planName: string;
    amountInr: number;
    checkoutUrl: string;
    orderId: string;
  } | null>(null);
  const [youpiOrderRefreshKey, setYoupiOrderRefreshKey] = React.useState(0);
  async function handleSelectAndOrder(planSlug: string) {
    if (planSlug === "trial-pass-48h") {
      setStatusMessage({
        type: "error",
        text: "The ₹1 trial has been discontinued. Choose Starter, Growth, or Pro.",
      });
      return;
    }
    setSelectedPlanSlug(planSlug);
    setBusyAction("select-order");
    setStatusMessage(null);
    const matchedPlan = initialPlans.find((plan) => plan.slug === planSlug);

    try {
      const returnUrl = typeof window !== "undefined" ? window.location.href : undefined;
      const liveRes = await fetch("/api/saas/youpi-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: planSlug,
          ...(returnUrl ? { returnUrl } : {}),
        }),
      });
      const liveData = await liveRes.json().catch(() => ({}));

      if (liveRes.ok && liveData?.order?.checkoutUrl) {
        const checkoutUrl = String(liveData.order.checkoutUrl);
        setOrder(null);
        setLiveCheckoutSession({
          planName: matchedPlan?.name ?? planSlug,
          amountInr: Number(liveData.order.expectedAmountInr ?? matchedPlan?.priceInr ?? 0),
          checkoutUrl,
          orderId: String(liveData.order.id ?? ""),
        });
        setYoupiOrderRefreshKey((prev: number) => prev + 1);

        const activeGatewayLabel =
          liveData.order.provider === "PAYLUMA" ||
          paymentAvailability.data?.provider === "PAYLUMA"
            ? "Payluma"
            : "YouPI-PG";
        const popup = window.open(checkoutUrl, "_blank", "noopener,noreferrer");
        setStatusMessage({
          type: "success",
          text: popup
            ? `${activeGatewayLabel} UPI checkout opened in a new tab. Pay using any UPI app and return here for automatic activation.`
            : `${activeGatewayLabel} UPI checkout is ready below. Click Open UPI Payment Page to pay.`,
        });

        setTimeout(() => {
          document
            .getElementById("youpi-live-checkout-banner")
            ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 50);

        await refreshOverview();
        return;
      }

      if (liveData?.code === "PAYMENT_VERIFICATION_OFFLINE") void paymentAvailability.mutate();
      const isLiveDisabled = liveData?.code === "YOUPI_LIVE_DISABLED";

      if (!isLiveDisabled) {
        setStatusMessage({
          type: "error",
          text:
            liveData?.error ||
            "Could not start UPI checkout. Please try again shortly or contact GymOS support.",
        });
        return;
      }

      const selectRes = await fetch("/api/saas/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: planSlug }),
      });
      const selectData = await selectRes.json().catch(() => ({}));
      if (!selectRes.ok) {
        setStatusMessage({
          type: "error",
          text: selectData.error || "Could not select subscription plan",
        });
        return;
      }

      const orderRes = await fetch("/api/saas/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: planSlug,
        }),
      });
      const orderData = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok) {
        setStatusMessage({
          type: "error",
          text: orderData.error || "Could not create UPI order",
        });
        return;
      }

      if (!orderData.configured) {
        setOrder({
          configured: false,
          code: orderData.code ?? "UPI_NOT_CONFIGURED",
          message:
            orderData.reason ??
            orderData.message ??
            "UPI payment collection is not configured for this environment yet.",
        });
      } else {
        const parsedAmount = Number(orderData.plan?.priceInr ?? orderData.amountInr);
        setOrder({
          configured: true,
          orderReference: String(orderData.orderRef ?? orderData.orderReference ?? ""),
          planName: String(orderData.plan?.name ?? orderData.planName ?? planSlug),
          amountInr: Number.isFinite(parsedAmount) ? parsedAmount : 0,
          upiIntentUri: String(orderData.upiIntentUri ?? ""),
          qrSvg: String(orderData.qrSvg ?? ""),
          payeeName: String(orderData.payeeName ?? "GymOS"),
          payeeVpa: String(orderData.upiVpa ?? orderData.payeeVpa ?? ""),
          signedOrderToken: String(orderData.signedOrderToken ?? ""),
        });
      }
      await refreshOverview();
    } catch {
      setStatusMessage({ type: "error", text: "Could not connect to the payment service. Please retry or contact GymOS support." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUploadProof(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setStatusMessage({
        type: "error",
        text: "Payment screenshot must be 4 MB or smaller.",
      });
      return;
    }

    setBusyAction("upload-proof");
    setStatusMessage(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/saas/payments/proof", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMessage({
          type: "error",
          text: data.error || "Failed to upload payment proof",
        });
        return;
      }
      setProofStorageKey(data.screenshotStorageKey ?? null);
      setProofFileName(file.name);
      setStatusMessage({
        type: "success",
        text: "Proof uploaded to private workspace storage.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPlanSlug || !utrNumber.trim()) {
      setStatusMessage({
        type: "error",
        text: "Select a plan and enter your 10-32 character UPI UTR reference.",
      });
      return;
    }
    setBusyAction("submit-payment");
    setStatusMessage(null);
    try {
      const res = await fetch("/api/saas/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: selectedPlanSlug,
          utrNumber: utrNumber.trim(),
          screenshotStorageKey: proofStorageKey ?? undefined,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMessage({
          type: "error",
          text: data.error || "Could not submit UPI payment",
        });
        return;
      }
      setUtrNumber("");
      setNotes("");
      setProofStorageKey(null);
      setProofFileName(null);
      setStatusMessage({
        type: "success",
        text: "Payment reference submitted! Activation occurs once Platform Super Admin verifies your UTR.",
      });
      await refreshOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) return;
    setBusyAction("create-ticket");
    setStatusMessage(null);
    try {
      const res = await fetch("/api/saas/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: ticketSubject.trim(),
          message: ticketMessage.trim(),
          priority: ticketPriority,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMessage({
          type: "error",
          text: data.error || "Could not submit support ticket",
        });
        return;
      }
      setTicketSubject("");
      setTicketMessage("");
      setStatusMessage({
        type: "success",
        text: "Support ticket submitted cleanly.",
      });
      await refreshOverview();
    } finally {
      setBusyAction(null);
    }
  }

  const { entitlement, usage } = overview;
  const activePeriodEndLabel =
    overview.currentSubscription?.status === "ACTIVE" &&
    overview.currentSubscription.currentPeriodEnd
      ? new Date(overview.currentSubscription.currentPeriodEnd).toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })
      : null;

  return (
    <div className="space-y-6">
      <PaymentAvailabilityNotice isSuperAdmin={isSuperAdmin} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-border/80 bg-card/80 p-5 shadow-sm">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-bold tracking-tight">Subscription & Plans</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>
              Workspace: <strong className="text-foreground">{accountName}</strong>
            </span>
            <span aria-hidden="true">•</span>
            <span>Status:</span>
            <Badge variant={entitlement.canMutateWorkspace ? "default" : "destructive"}>
              {formatWorkspaceEntitlementLabel(entitlement.state, isSuperAdmin)}
            </Badge>
            {activePeriodEndLabel && (
              <>
                <span aria-hidden="true">•</span>
                <span>Valid until {activePeriodEndLabel}</span>
              </>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-background/60 px-3 py-1.5 text-muted-foreground">
            <Building2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>
              Branches:{" "}
              <strong className="text-foreground">
                {usage.locationsCount}
                {usage.maxLocations !== null ? ` / ${usage.maxLocations}` : " / Unlimited"}
              </strong>
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-background/60 px-3 py-1.5 text-muted-foreground">
            <Users className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>
              Members:{" "}
              <strong className="text-foreground">
                {usage.membersCount}
                {usage.maxMembers !== null ? ` / ${usage.maxMembers}` : " / Unlimited"}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {overview.entitlement.canMutateWorkspace && overview.currentSubscription?.status === "ACTIVE" && overview.currentSubscription && overview.currentSubscription.priceInr > 1 && (
        <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-sm">
          Your paid plan is active.{" "}
          <a href="/dashboard/communications" className="font-medium underline">
            Connect WhatsApp
          </a>{" "}
          to automate member reminders and receipts.
        </p>
      )}

      {statusMessage && (
        <div
          role={statusMessage.type === "error" ? "alert" : "status"}
          className={`rounded-xl border p-3.5 text-sm flex items-center gap-2.5 ${
            statusMessage.type === "error"
              ? "border-destructive/50 bg-destructive/10 text-destructive"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          }`}
        >
          {statusMessage.type === "error" ? (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {!canManageBilling && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          Only the workspace Owner can choose a plan or make subscription payments. You can still view current usage and submit support requests below.
        </div>
      )}

      {!isSuperAdmin && !entitlement.canMutateWorkspace && entitlement.state !== "SUSPENDED" && (
        <p role="status" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
          Choose a plan below to restore member updates and payment collection.
        </p>
      )}

      {!isSuperAdmin && entitlement.state === "ACTIVE_TRIAL" && (
        <p role="status" className="rounded-lg border border-primary/25 bg-primary/5 px-4 py-2.5 text-xs text-foreground">
          Your 48-hour free trial includes <strong>1 gym branch</strong> and up to{" "}
          <strong>10 active members</strong>. Upgrade anytime below to unlock full capacity.
        </p>
      )}

      {(hasMonthlyPlans || hasYearlyPlans) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Billing cycle"
            className="inline-flex items-center rounded-full border border-border bg-card p-1 shadow-xs"
          >
            <button
              type="button"
              onClick={() => handleCycleChange("monthly")}
              aria-pressed={billingCycle === "monthly"}
              disabled={!hasMonthlyPlans}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all duration-200 disabled:opacity-50 ${
                billingCycle === "monthly"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Monthly (30 days)
            </button>
            <button
              type="button"
              onClick={() => handleCycleChange("yearly")}
              aria-pressed={billingCycle === "yearly"}
              disabled={!hasYearlyPlans}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-all duration-200 disabled:opacity-50 ${
                billingCycle === "yearly"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <span>1 Year (365 days)</span>
              {hasYearlyPlans && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    billingCycle === "yearly"
                      ? "bg-white/20 text-white"
                      : "bg-emerald-500/15 text-emerald-700"
                  }`}
                >
                  Save ~17%
                </span>
              )}
            </button>
          </div>
          {billingCycle === "yearly" && hasYearlyPlans && (
            <span className="text-xs font-medium text-emerald-700">
              2 months free with annual billing
            </span>
          )}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {visiblePlans.map((plan) => {
          const isCurrent =
            overview.currentSubscription?.planSlug === plan.slug &&
            overview.currentSubscription.status === "ACTIVE";
          const isSelected = selectedPlanSlug === plan.slug;
          const isPopular =
            plan.slug === "growth-monthly" || plan.slug === "growth-yearly";
          const isYearly = plan.billingCycleDays >= 300;
          const equivalentMonthly = isYearly
            ? Math.round(plan.priceInr / 12)
            : null;
          const features = resolveCommercialPlanFeatures(plan);

          return (
            <Card
              key={plan.slug}
              className={`flex h-full flex-col justify-between transition-all ${
                isSelected || isPopular
                  ? "border-primary/70 ring-1 ring-primary/50 bg-primary/[0.03]"
                  : "hover:border-primary/40"
              }`}
            >
              <div>
                <CardHeader className="pb-4">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-lg">{plan.name}</CardTitle>
                    <div className="flex items-center gap-1.5">
                      {isPopular && !isCurrent && <Badge variant="secondary">Popular</Badge>}
                      {isCurrent && <Badge>Current Plan</Badge>}
                    </div>
                  </div>
                  {plan.description && (
                    <CardDescription className="min-h-[2.5rem]">{plan.description}</CardDescription>
                  )}
                </CardHeader>
                <CardContent className="space-y-4 pb-4">
                  <div className="space-y-1">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-3xl font-bold tracking-tight">
                        ₹{plan.priceInr.toLocaleString("en-IN")}
                      </span>
                      <span className="text-xs font-normal text-muted-foreground">
                        {isYearly ? "/ 1 year (365 days)" : `/ ${plan.billingCycleDays} days`}
                      </span>
                    </div>
                    {equivalentMonthly !== null && (
                      <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        ≈ ₹{equivalentMonthly.toLocaleString("en-IN")}/month billed annually
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2 border-y border-border/70 py-2.5 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <Users className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      {plan.maxMembers === null
                        ? "Unlimited members"
                        : `Up to ${plan.maxMembers} members`}
                    </span>
                    <span aria-hidden="true">•</span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <Building2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      {plan.maxLocations === null
                        ? "Unlimited branches"
                        : `${plan.maxLocations} branch${plan.maxLocations === 1 ? "" : "es"}`}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      What&apos;s included
                    </p>
                    <ul className="space-y-2">
                      {features.map((feature) => (
                        <li
                          key={feature}
                          className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"
                        >
                          <Check
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                            aria-hidden="true"
                          />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </CardContent>
              </div>

              <div className="px-6 pb-6 pt-2">
                <Button
                  type="button"
                  disabled={!canManageBilling || busyAction !== null || !upiAvailable}
                  variant={isSelected || isPopular ? "default" : "outline"}
                  className="w-full"
                  onClick={() => handleSelectAndOrder(plan.slug)}
                >
                  <CreditCard className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  {busyAction === "select-order" && isSelected
                    ? "Opening checkout…"
                    : isCurrent
                      ? `Renew ₹${plan.priceInr.toLocaleString("en-IN")} via UPI`
                      : `Pay ₹${plan.priceInr.toLocaleString("en-IN")} via UPI`}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      {liveCheckoutSession && (
        <Card
          id="youpi-live-checkout-banner"
          className="border-emerald-500/40 bg-emerald-500/5"
        >
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between gap-2 text-base">
              <span>UPI Checkout Ready — {liveCheckoutSession.planName}</span>
              <Badge variant="default">
                ₹{liveCheckoutSession.amountInr.toLocaleString("en-IN")}
              </Badge>
            </CardTitle>
            <CardDescription>
              Pay via PhonePe, Google Pay, Paytm, or BHIM. Your subscription activates automatically as soon as payment is confirmed.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <Button asChild>
              <a
                href={liveCheckoutSession.checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <CreditCard className="h-4 w-4 mr-1.5" aria-hidden="true" />
                Open UPI Payment Page
                <ExternalLink className="h-3.5 w-3.5 ml-1.5" aria-hidden="true" />
              </a>
            </Button>
          </CardContent>
        </Card>
      )}

      {order && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <QrCode className="h-4 w-4" />
              UPI Payment Instructions
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!order.configured ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm space-y-1">
                <p className="font-semibold">{order.message}</p>
                <p className="text-xs text-muted-foreground">
                  Code: {order.code}. Once Platform Super Admin configures SAAS_UPI_VPA and SAAS_UPI_PAYEE_NAME, QR codes and UPI deep links become active automatically.
                </p>
              </div>
            ) : (
              <div className="grid gap-6 md:grid-cols-2 items-center">
                <div className="space-y-2 text-sm">
                  <p>
                    Plan: <strong>{order.planName}</strong> —{" "}
                    <strong>₹{order.amountInr.toLocaleString("en-IN")}</strong>
                  </p>
                  <p>
                    Order Reference: <code className="text-xs">{order.orderReference}</code>
                  </p>
                  <p>
                    Payee: <strong>{order.payeeName}</strong> ({order.payeeVpa})
                  </p>
                  <Button asChild size="sm">
                    <a href={order.upiIntentUri}>Open UPI App</a>
                  </Button>
                </div>
                <div
                  className="max-w-[200px] rounded-lg border bg-white p-3"
                  dangerouslySetInnerHTML={{ __html: order.qrSvg }}
                />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div id="youpi-live-checkout">
        <YoupiLiveOrderCard
          key={youpiOrderRefreshKey}
          selectedPlanSlug={selectedPlanSlug}
          selectedPlanName={selectedPlanObj?.name}
          selectedPlanPriceInr={selectedPlanObj?.priceInr}
          canManageBilling={canManageBilling}
          onOrderVerified={() => void refreshOverview()}
        />
      </div>

      {canManageBilling && (
        <Card>
          <CardHeader className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Paid Directly via Manual UPI? (Optional)</CardTitle>
                <CardDescription>
                  Submit a 10–32 character UPI UTR reference if you paid manually instead of Instant UPI checkout.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setManualUtrExpanded((prev) => !prev)}
              >
                {manualUtrExpanded || !upiAvailable ? (
                  <>
                    Hide Form
                    <ChevronUp className="h-3.5 w-3.5 ml-1" />
                  </>
                ) : (
                  <>
                    Submit UTR Reference
                    <ChevronDown className="h-3.5 w-3.5 ml-1" />
                  </>
                )}
              </Button>
            </div>
          </CardHeader>
          {(manualUtrExpanded || !upiAvailable) && (
            <CardContent className="border-t pt-4">
              <form onSubmit={handleSubmitPayment} className="space-y-4 max-w-xl">
                <div className="space-y-1.5">
                  <Label htmlFor="utrNumber">UPI UTR / Reference Number</Label>
                  <Input
                    id="utrNumber"
                    value={utrNumber}
                    onChange={(e) => setUtrNumber(e.target.value)}
                    placeholder="e.g. UTR202611260001"
                    required
                    minLength={10}
                    maxLength={32}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="proofUpload">Payment Screenshot (Optional, PNG/JPG/WebP &le; 4 MB)</Label>
                  <div className="flex items-center gap-3">
                    <Input
                      id="proofUpload"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleUploadProof}
                      disabled={busyAction !== null}
                    />
                    {proofFileName && (
                      <span className="text-xs text-emerald-600 flex items-center gap-1 shrink-0">
                        <FileUp className="h-3.5 w-3.5" />
                        {proofFileName}
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="paymentNotes">Notes (Optional)</Label>
                  <Input
                    id="paymentNotes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional payment note"
                    maxLength={500}
                  />
                </div>

                <Button type="submit" disabled={busyAction !== null}>
                  <ShieldCheck className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  {busyAction === "submit-payment"
                    ? "Submitting UTR..."
                    : "Submit for Verification"}
                </Button>
              </form>
            </CardContent>
          )}
        </Card>
      )}

      <YoupiSandboxOrderCard
        selectedPlanSlug={selectedPlanSlug}
        canManageBilling={canManageBilling}
      />

      {overview.payments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent Manual Payments</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 pr-3">Plan</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">UTR</th>
                    <th className="py-2 pr-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {overview.payments.map((pay) => (
                    <tr key={pay.id}>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {new Date(pay.submittedAt).toLocaleDateString("en-IN")}
                      </td>
                      <td className="py-2 pr-3">{pay.planName}</td>
                      <td className="py-2 pr-3">₹{pay.amountInr.toLocaleString("en-IN")}</td>
                      <td className="py-2 pr-3 font-mono text-xs">{pay.utrNumber}</td>
                      <td className="py-2 pr-3 space-y-1">
                        <Badge
                          variant={
                            pay.status === "VERIFIED"
                              ? "default"
                              : pay.status === "REJECTED"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {pay.status}
                        </Badge>
                        {pay.rejectionReason && (
                          <p className="text-xs text-destructive">{pay.rejectionReason}</p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card id="support">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <LifeBuoy className="h-4 w-4" />
                Billing & Account Support
              </CardTitle>
              <CardDescription>
                Need help with billing, onboarding, or plan changes? Reach us directly or send a ticket below.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild size="sm" variant="outline">
                <a href="https://wa.me/919315515700" target="_blank" rel="noopener noreferrer">
                  <MessageCircle className="h-3.5 w-3.5 mr-1.5 text-emerald-600" />
                  WhatsApp (+91 93155 15700)
                </a>
              </Button>
              <Button asChild size="sm" variant="outline">
                <a href="mailto:kamleshg9569@gmail.com">
                  <Mail className="h-3.5 w-3.5 mr-1.5" />
                  Email Support
                </a>
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <form onSubmit={handleCreateTicket} className="space-y-3 max-w-xl">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2 space-y-1">
                <Label htmlFor="ticketSubject">Subject</Label>
                <Input
                  id="ticketSubject"
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  placeholder="e.g. Payment UTR verification / Trial extension"
                  required
                  minLength={3}
                  maxLength={160}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ticketPriority">Priority</Label>
                <select
                  id="ticketPriority"
                  value={ticketPriority}
                  onChange={(e) =>
                    setTicketPriority(e.target.value as "LOW" | "MEDIUM" | "HIGH")
                  }
                  className="h-9 w-full cursor-pointer appearance-auto rounded-md border border-input bg-background px-3 text-sm text-foreground [&_option]:bg-card [&_option]:text-foreground"
                >
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ticketMessage">Message</Label>
              <textarea
                id="ticketMessage"
                value={ticketMessage}
                onChange={(e) => setTicketMessage(e.target.value)}
                rows={3}
                required
                minLength={5}
                maxLength={4000}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                placeholder="Describe your request..."
              />
            </div>
            <Button type="submit" disabled={busyAction !== null}>
              <Send className="h-4 w-4" aria-hidden="true" />
              {busyAction === "create-ticket" ? "Sending..." : "Submit Support Ticket"}
            </Button>
          </form>

          {tickets.length > 0 && (
            <div className="space-y-2 border-t pt-4">
              <p className="text-xs font-semibold uppercase text-muted-foreground">
                Recent Tickets
              </p>
              {tickets.map((t) => (
                <div key={t.id} className="rounded-lg border p-3 text-sm space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{t.subject}</span>
                    <Badge variant="outline">{t.status}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{t.message}</p>
                  {t.adminNotes && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-300">
                      Reply: {t.adminNotes}
                    </p>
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
