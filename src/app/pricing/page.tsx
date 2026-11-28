import Link from "next/link";
import { auth } from "@/lib/auth";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";
import { Reveal } from "@/components/marketing/reveal";
import {
  getPublicCommercialPlans,
  type CommercialPlanDTO,
} from "@/lib/saas/subscriptions";
import { ArrowRight, Check, MapPin, Users } from "lucide-react";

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
      <div className="mx-auto max-w-6xl px-4 pb-8 pt-14 sm:px-6 md:pt-20">
        <div className="max-w-2xl">
          <p className="eyebrow animate-fade">Pricing</p>
          <h1 className="animate-rise mt-3 text-balance text-4xl font-semibold leading-[1.06] tracking-[-0.03em] text-foreground sm:text-[3.2rem]">
            Start free.
            <span className="headline-gradient mt-1 block">Upgrade via UPI when ready.</span>
          </h1>
          <p className="animate-rise mt-5 max-w-xl text-pretty text-[15px] leading-relaxed text-muted-foreground md:text-[17px] [animation-delay:80ms]">
            No card at signup. After your 48-hour Pro evaluation, choose the plan that matches your
            gym size and branch count.
          </p>
        </div>

        <div className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {plans.map((plan, index) => {
            const highlighted = plan.slug === "growth-monthly";
            return (
              <Reveal key={plan.slug} delay={index * 70}>
                <div
                  className={`tile tile-hover flex h-full flex-col justify-between p-6 ${
                    highlighted
                      ? "border-primary/35 bg-gradient-to-b from-primary/[0.06] to-card dark:from-primary/[0.12] dark:to-transparent"
                      : ""
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="text-[15px] font-semibold text-foreground">{plan.name}</h2>
                      {highlighted && (
                        <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-primary">
                          Most popular
                        </span>
                      )}
                    </div>
                    <p className="mt-2.5 text-[12.5px] leading-relaxed text-muted-foreground">
                      {plan.description}
                    </p>

                    <p className="mt-5 flex items-baseline gap-1">
                      <span className="text-[2rem] font-semibold tracking-tight text-foreground">
                        ₹{plan.priceInr.toLocaleString("en-IN")}
                      </span>
                      <span className="text-[12px] text-muted-foreground">
                        / {plan.billingCycleDays} days
                      </span>
                    </p>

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
                          : `${plan.maxLocations} locations`}
                      </span>
                    </div>

                    <ul className="mt-5 space-y-2.5">
                      {plan.features.map((feat) => (
                        <li
                          key={feat}
                          className="flex items-start gap-2 text-[12.5px] leading-relaxed text-muted-foreground"
                        >
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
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
                    className={`group mt-7 inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-semibold transition-all duration-300 ${
                      highlighted
                        ? "bg-primary text-primary-foreground hover:opacity-90"
                        : "border border-border text-foreground hover:border-primary/40"
                    }`}
                  >
                    {session?.user?.id
                      ? `Pay ₹${plan.priceInr.toLocaleString("en-IN")} via UPI`
                      : "Start 48-hour trial"}
                    <ArrowRight
                      className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </Link>
                </div>
              </Reveal>
            );
          })}
        </div>

        <Reveal className="mt-10">
          <div className="tile-flat flex flex-col items-start justify-between gap-3 px-5 py-4 text-[12.5px] text-muted-foreground sm:flex-row sm:items-center">
            <p>All prices are in INR. No setup fee, no forced auto-debit.</p>
            <p>Your records stay readable if a plan lapses.</p>
          </div>
        </Reveal>
      </div>
    </PublicSiteChrome>
  );
}
