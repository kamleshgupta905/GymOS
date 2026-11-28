import Link from "next/link";
import { auth } from "@/lib/auth";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";
import {
  getPublicCommercialPlans,
  type CommercialPlanDTO,
} from "@/lib/saas/subscriptions";
import { CheckCircle2 } from "lucide-react";

export const dynamic = "force-dynamic";

const FALLBACK_COMMERCIAL_PLANS: CommercialPlanDTO[] = [
  {
    id: "trial-pass-48h",
    slug: "trial-pass-48h",
    name: "48-Hour Trial Pass",
    description: "Pay ₹1 via YouPI-PG UPI for 48 hours of full Pro Multi-Branch access.",
    priceInr: 1,
    billingCycleDays: 2,
    maxMembers: null,
    maxLocations: 5,
    features: [
      "Full Pro features (48 hours)",
      "Up to 5 gym locations",
      "Unlimited active members",
      "Instant YouPI-PG UPI activation",
    ],
    sortOrder: 0,
  },
  {
    id: "starter-monthly",
    slug: "starter-monthly",
    name: "Starter",
    description: "Built for single-location neighborhood gyms getting off spreadsheets.",
    priceInr: 999,
    billingCycleDays: 30,
    maxMembers: 150,
    maxLocations: 1,
    features: [
      "Up to 150 active members",
      "1 gym branch location",
      "QR attendance & digital receipts",
      "In-app notifications & audit trail",
    ],
    sortOrder: 1,
  },
  {
    id: "growth-monthly",
    slug: "growth-monthly",
    name: "Growth",
    description: "Designed for growing gyms managing renewals, leads, and supplements.",
    priceInr: 1999,
    billingCycleDays: 30,
    maxMembers: 500,
    maxLocations: 1,
    features: [
      "Up to 500 active members",
      "1 gym branch location",
      "Leads, overdue tracking & analytics",
      "Staff RBAC & private document vault",
    ],
    sortOrder: 2,
  },
  {
    id: "pro-monthly",
    slug: "pro-monthly",
    name: "Pro",
    description: "Full multi-branch control with unlimited members and priority support.",
    priceInr: 3499,
    billingCycleDays: 30,
    maxMembers: null,
    maxLocations: 5,
    features: [
      "Unlimited members",
      "Up to 5 gym locations",
      "Cross-branch owner analytics",
      "Priority email & ticket support",
    ],
    sortOrder: 3,
  },
];

export default async function PricingPage() {
  const session = await auth().catch(() => null);
  let plans: CommercialPlanDTO[] = FALLBACK_COMMERCIAL_PLANS;

  try {
    const dbPlans = await getPublicCommercialPlans();
    if (dbPlans.length > 0) {
      plans = dbPlans;
    }
  } catch {
    // Keep page renderable when built or visited without a live DB connection.
  }

  return (
    <PublicSiteChrome isAuthenticated={Boolean(session?.user?.id)}>
      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16 space-y-12">
        <div className="max-w-2xl space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
            Simple Monthly INR Plans
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold text-white">
            Start with a 48-hour free trial, upgrade via UPI only when ready.
          </h1>
          <p className="text-slate-300 text-sm sm:text-base">
            No credit card is collected at signup. After your 48-hour Pro evaluation period, choose the plan that matches your gym size and branch count.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
          {plans.map((plan) => {
            const highlighted = plan.slug === "growth-monthly";
            return (
              <div
                key={plan.slug}
                className={`rounded-xl border p-6 flex flex-col justify-between space-y-6 ${
                  highlighted
                    ? "border-emerald-500 bg-slate-900"
                    : "border-slate-800 bg-slate-950"
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xl font-bold text-white">{plan.name}</h2>
                    {highlighted && (
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                        Popular
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-400">{plan.description}</p>
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-bold text-white">
                      ₹{plan.priceInr.toLocaleString("en-IN")}
                    </span>
                    <span className="text-xs text-slate-400">
                      / {plan.billingCycleDays} days
                    </span>
                  </div>
                  <div className="text-xs text-slate-300 space-y-1 border-t border-slate-800 pt-3">
                    <p>
                      Members:{" "}
                      <strong>
                        {plan.maxMembers === null ? "Unlimited" : `Up to ${plan.maxMembers}`}
                      </strong>
                    </p>
                    <p>
                      Locations:{" "}
                      <strong>
                        {plan.maxLocations === null ? "Unlimited" : `Up to ${plan.maxLocations}`}
                      </strong>
                    </p>
                  </div>
                  <ul className="space-y-2 text-sm text-slate-300">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Link
                  href={
                    session?.user?.id
                      ? `/dashboard/billing?plan=${encodeURIComponent(plan.slug)}`
                      : "/signup"
                  }
                  className={`block w-full text-center rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors ${
                    highlighted
                      ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                      : "border border-slate-700 text-white hover:bg-slate-900"
                  }`}
                >
                  {session?.user?.id
                    ? `Pay ₹${plan.priceInr.toLocaleString("en-IN")} via YouPI-PG`
                    : "Start 48-Hour Trial"}
                </Link>
              </div>
            );
          })}
        </div>
      </div>
    </PublicSiteChrome>
  );
}
