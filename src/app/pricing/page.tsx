import type { Metadata } from "next";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";
import { Reveal } from "@/components/marketing/reveal";
import { PricingPlansSection } from "@/components/marketing/PricingPlansSection";
import { buildOgImageMetadata, getMetadataBaseUrl, APP_NAME, OG_IMAGE_PATH } from "@/lib/site-config";
import {
  getPublicCommercialPlans,
  type CommercialPlanDTO,
} from "@/lib/saas/subscriptions";

export const dynamic = "force-dynamic";

const PRICING_TITLE = "GymOS Pricing — Plans from ₹999/mo + 48-Hour Free Trial";
const PRICING_DESC =
  "Start with a 48-hour free trial (1 branch, up to 10 members). Upgrade anytime to Monthly or 1-Year plans via instant UPI.";
const ORIGIN = getMetadataBaseUrl().toString().replace(/\/+$/, "");

export const metadata: Metadata = {
  title: PRICING_TITLE,
  description: PRICING_DESC,
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: `${ORIGIN}/pricing`,
    siteName: APP_NAME,
    title: PRICING_TITLE,
    description: PRICING_DESC,
    images: [buildOgImageMetadata(PRICING_TITLE)],
  },
  twitter: {
    card: "summary_large_image",
    title: PRICING_TITLE,
    description: PRICING_DESC,
    images: [`${ORIGIN}${OG_IMAGE_PATH}`],
  },
};

const FALLBACK_COMMERCIAL_PLANS: CommercialPlanDTO[] = [
  {
    id: "starter-monthly",
    slug: "starter-monthly",
    name: "Starter Monthly",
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
    name: "Growth Monthly",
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
    name: "Pro Multi-Branch",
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
  {
    id: "starter-yearly",
    slug: "starter-yearly",
    name: "Starter Yearly",
    description: "Built for single-location neighborhood gyms — 1 year (2 months free).",
    priceInr: 9990,
    billingCycleDays: 365,
    maxMembers: 150,
    maxLocations: 1,
    features: [
      "Up to 150 active members",
      "1 gym branch location",
      "QR attendance & digital receipts",
      "In-app notifications & audit trail",
    ],
    sortOrder: 4,
  },
  {
    id: "growth-yearly",
    slug: "growth-yearly",
    name: "Growth Yearly",
    description: "Designed for growing gyms managing renewals & supplements — 1 year (2 months free).",
    priceInr: 19990,
    billingCycleDays: 365,
    maxMembers: 500,
    maxLocations: 1,
    features: [
      "Up to 500 active members",
      "1 gym branch location",
      "Leads, overdue tracking & analytics",
      "Staff RBAC & private document vault",
    ],
    sortOrder: 5,
  },
  {
    id: "pro-yearly",
    slug: "pro-yearly",
    name: "Pro Multi-Branch Yearly",
    description: "Full multi-branch control with unlimited members — 1 year (2 months free).",
    priceInr: 34990,
    billingCycleDays: 365,
    maxMembers: null,
    maxLocations: 5,
    features: [
      "Unlimited members",
      "Up to 5 gym locations",
      "Cross-branch owner analytics",
      "Priority email & ticket support",
    ],
    sortOrder: 6,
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
            No card at signup. Your 48-hour free trial includes 1 location and up to 10 members —
            choose a monthly or 1-year plan whenever your gym is ready.
          </p>
        </div>

        <PricingPlansSection
          plans={plans}
          isAuthenticated={Boolean(session?.user?.id)}
          variant="pricing-page"
        />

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
