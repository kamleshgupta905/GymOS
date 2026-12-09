"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Check, MapPin, Users } from "lucide-react";
import type { CommercialPlanDTO } from "@/lib/saas/subscriptions";
import { resolveCommercialPlanFeatures } from "@/lib/saas/plan-features";

export function PricingPlansSection({
  plans,
  isAuthenticated,
  variant = "pricing-page",
}: {
  plans: CommercialPlanDTO[];
  isAuthenticated: boolean;
  variant?: "pricing-page" | "home-page";
}) {
  const monthlyPlans = React.useMemo(
    () => plans.filter((p) => p.billingCycleDays < 300),
    [plans],
  );
  const yearlyPlans = React.useMemo(
    () => plans.filter((p) => p.billingCycleDays >= 300),
    [plans],
  );
  const hasBothCycles = monthlyPlans.length > 0 && yearlyPlans.length > 0;
  const [cycle, setCycle] = React.useState<"monthly" | "yearly">("monthly");

  const visiblePlans = React.useMemo(() => {
    if (!hasBothCycles) return plans;
    return cycle === "yearly" ? yearlyPlans : monthlyPlans;
  }, [hasBothCycles, cycle, plans, monthlyPlans, yearlyPlans]);

  return (
    <div>
      {hasBothCycles && (
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Billing cycle"
            className="inline-flex items-center rounded-full border border-border bg-card p-1 shadow-xs"
          >
            <button
              type="button"
              onClick={() => setCycle("monthly")}
              aria-pressed={cycle === "monthly"}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all duration-200 ${
                cycle === "monthly"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Monthly (30 days)
            </button>
            <button
              type="button"
              onClick={() => setCycle("yearly")}
              aria-pressed={cycle === "yearly"}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-all duration-200 ${
                cycle === "yearly"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <span>1 Year (365 days)</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  cycle === "yearly"
                    ? "bg-white/20 text-white"
                    : "bg-emerald-500/15 text-emerald-700"
                }`}
              >
                Save ~17%
              </span>
            </button>
          </div>
          {cycle === "yearly" && (
            <span className="text-xs font-medium text-emerald-700">
              2 months free compared to monthly billing
            </span>
          )}
        </div>
      )}

      <div
        className={`mt-8 grid gap-4 md:grid-cols-2 ${
          visiblePlans.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"
        }`}
      >
        {visiblePlans.map((plan) => {
          const highlighted =
            plan.slug === "growth-monthly" || plan.slug === "growth-yearly";
          const isYearly = plan.billingCycleDays >= 300;
          const equivalentMonthly = isYearly
            ? Math.round(plan.priceInr / 12)
            : null;

          return (
            <div
              key={plan.slug}
              className={`tile tile-hover flex h-full flex-col justify-between p-6 ${
                highlighted
                  ? "border-primary/35 bg-gradient-to-b from-primary/[0.06] to-card dark:from-primary/[0.12] dark:to-transparent"
                  : ""
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-[15px] font-semibold text-foreground">
                    {plan.name}
                  </h3>
                  {highlighted && (
                    <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-primary">
                      Most popular
                    </span>
                  )}
                </div>
                {plan.description && (
                  <p className="mt-2.5 min-h-[2.5rem] text-[12.5px] leading-relaxed text-muted-foreground">
                    {plan.description}
                  </p>
                )}

                <p className="mt-5 flex items-baseline gap-1">
                  <span className="text-[2rem] font-semibold tracking-tight text-foreground">
                    ₹{plan.priceInr.toLocaleString("en-IN")}
                  </span>
                  <span className="text-[12px] text-muted-foreground">
                    {isYearly ? "/ 1 year (365 days)" : `/ ${plan.billingCycleDays} days`}
                  </span>
                </p>
                {equivalentMonthly !== null && (
                  <p className="mt-1 text-[11.5px] font-medium text-emerald-700">
                    ≈ ₹{equivalentMonthly.toLocaleString("en-IN")}/month billed annually
                  </p>
                )}

                <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4 text-[11.5px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    {plan.maxMembers === null
                      ? "Unlimited members"
                      : `${plan.maxMembers} members`}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    {plan.maxLocations === null
                      ? "Unlimited locations"
                      : plan.maxLocations === 1
                        ? "1 location"
                        : `${plan.maxLocations} locations`}
                  </span>
                </div>

                <ul className="mt-5 space-y-2.5">
                  {resolveCommercialPlanFeatures(plan).map((feat) => (
                    <li
                      key={feat}
                      className="flex items-start gap-2 text-[12.5px] leading-relaxed text-muted-foreground"
                    >
                      <Check
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                href={
                  isAuthenticated
                    ? `/dashboard/billing?plan=${encodeURIComponent(plan.slug)}`
                    : "/signup"
                }
                className={`group mt-7 inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-semibold transition-all duration-300 ${
                  highlighted
                    ? "bg-primary text-primary-foreground hover:opacity-90"
                    : "border border-border text-foreground hover:border-primary/40"
                }`}
              >
                {isAuthenticated
                  ? `Pay ₹${plan.priceInr.toLocaleString("en-IN")} via UPI`
                  : variant === "home-page"
                    ? "Try free for 48 hours"
                    : "Start 48-hour trial"}
                <ArrowRight
                  className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </Link>
            </div>
          );
        })}
      </div>
    </div>
  );
}
