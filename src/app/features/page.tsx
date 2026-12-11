import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";
import { Reveal } from "@/components/marketing/reveal";
import { buildOgImageMetadata, getMetadataBaseUrl, APP_NAME, OG_IMAGE_PATH } from "@/lib/site-config";
import {
  ArrowRight,
  BadgeCheck,
  Check,
  Dumbbell,
  ShieldCheck,
} from "lucide-react";

const FEATURES_TITLE = "GymOS Features — QR Attendance, GST Bills, WhatsApp & UPI";
const FEATURES_DESC =
  "Explore GymOS tools: member directory, QR check-in, GST invoices, leads & overdue tracking, trainer commissions, and multi-branch control.";
const FEATURES_ORIGIN = getMetadataBaseUrl().toString().replace(/\/+$/, "");

export const metadata: Metadata = {
  title: FEATURES_TITLE,
  description: FEATURES_DESC,
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: `${FEATURES_ORIGIN}/features`,
    siteName: APP_NAME,
    title: FEATURES_TITLE,
    description: FEATURES_DESC,
    images: [buildOgImageMetadata(FEATURES_TITLE)],
  },
  twitter: {
    card: "summary_large_image",
    title: FEATURES_TITLE,
    description: FEATURES_DESC,
    images: [`${FEATURES_ORIGIN}${OG_IMAGE_PATH}`],
  },
};

const FEATURE_GROUPS = [
  {
    icon: ShieldCheck,
    heading: "Tenant isolation & security",
    points: [
      "Tenant-scoped queries across accounts, gyms, members and payments.",
      "Role-based permissions for owners, managers, trainers and staff.",
      "Private document vault with short-lived signed URLs.",
      "Audit history, strict rate limits and Zod validation on every write.",
    ],
  },
  {
    icon: Dumbbell,
    heading: "Day-to-day operations",
    points: [
      "Member directory with automatic Active / Expired validity.",
      "Membership plans, GST invoicing, bills and printable receipts.",
      "QR check-in attendance, class schedules and trainer rosters.",
      "Leads follow-up, overdue tracking and daily financial summaries.",
    ],
  },
  {
    icon: BadgeCheck,
    heading: "Self-service lifecycle",
    points: [
      "48-hour free trial (1 location, up to 10 members) provisioned automatically on signup.",
      "Live trial countdown and a guided workspace setup checklist.",
      "Server-authoritative expiry checks — data stays readable afterwards.",
      "Transparent UPI billing with UTR reference and manual verification.",
    ],
  },
] as const;

export default async function FeaturesPage() {
  const session = await auth().catch(() => null);

  return (
    <PublicSiteChrome isAuthenticated={Boolean(session?.user?.id)}>
      <div className="mx-auto max-w-6xl px-4 pb-8 pt-14 sm:px-6 md:pt-20">
        <div className="max-w-3xl">
          <p className="eyebrow animate-fade">Features</p>
          <h1 className="animate-rise mt-3 text-balance text-4xl font-semibold leading-[1.06] tracking-[-0.03em] text-foreground sm:text-[3.2rem]">
            Every tool a modern gym needs.
            <span className="headline-gradient mt-1 block">None of the clutter.</span>
          </h1>
          <p className="animate-rise mt-5 max-w-xl text-pretty text-[15px] leading-relaxed text-muted-foreground md:text-[17px] [animation-delay:80ms]">
            Designed for single-branch fitness clubs and scaling multi-location gym brands across
            India — with tenant isolation built into every query.
          </p>
        </div>

        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {FEATURE_GROUPS.map((group, index) => {
            const Icon = group.icon;
            return (
              <Reveal key={group.heading} delay={index * 90}>
                <section className="group tile tile-hover h-full p-6">
                  <span className="icon-chip">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h2 className="mt-5 text-[15px] font-semibold text-foreground">
                    {group.heading}
                  </h2>
                  <ul className="mt-4 space-y-3">
                    {group.points.map((point) => (
                      <li
                        key={point}
                        className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-muted-foreground"
                      >
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              </Reveal>
            );
          })}
        </div>

        <Reveal className="mt-14">
          <div className="grid items-stretch gap-4 overflow-hidden lg:grid-cols-2">
            <figure className="frame group">
              <div className="relative aspect-[4/3] overflow-hidden lg:h-full">
                <Image
                  src="/images/gym-training.jpg"
                  alt="A trainer coaching a member on a cable machine"
                  width={880}
                  height={1184}
                  sizes="(min-width: 1024px) 50vw, 100vw"
                  className="h-full w-full object-cover object-[center_30%] transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                />
              </div>
            </figure>

            <div className="tile flex flex-col justify-center p-8 sm:p-10">
              <h2 className="text-balance text-2xl font-semibold tracking-[-0.02em] text-foreground">
                Staff spend time with members, not with software.
              </h2>
              <ul className="mt-6 space-y-3.5">
                {[
                  "Check-in in one scan at the door",
                  "Receipts sent the moment a payment lands",
                  "One dashboard for every branch",
                ].map((line) => (
                  <li key={line} className="flex items-center gap-3 text-[14px] text-foreground">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10">
                      <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    </span>
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Reveal>

        <Reveal className="mt-16">
          <div className="relative overflow-hidden rounded-[32px] border border-border bg-card px-6 py-10 shadow-sm sm:px-10 dark:border-white/[0.08] dark:bg-[#0a0c10] dark:shadow-none">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_20%_0%,rgba(16,185,129,0.14),transparent_60%)]"
            />
            <div className="relative flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
              <div className="max-w-xl">
                <h2 className="text-balance text-2xl font-semibold tracking-[-0.02em] text-foreground">
                  Try every feature for 48 hours.
                </h2>
                <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
                  Start immediately with your own workspace link and ready-made membership plans.
                </p>
              </div>
              <Link
                href="/signup"
                className="group inline-flex shrink-0 items-center gap-2 rounded-full bg-primary px-6 py-3 text-[14px] font-semibold text-primary-foreground transition-all duration-300 hover:-translate-y-0.5 hover:opacity-90"
              >
                Start free trial
                <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
              </Link>
            </div>
          </div>
        </Reveal>
      </div>
    </PublicSiteChrome>
  );
}
