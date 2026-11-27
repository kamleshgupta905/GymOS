import Link from "next/link";
import { auth } from "@/lib/auth";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  QrCode,
  ReceiptIndianRupee,
  ShieldCheck,
  Users,
} from "lucide-react";

const PILLARS = [
  {
    icon: Clock,
    title: "48-Hour Full Access Trial",
    body: "Sign up with Google or email + Cloudflare Turnstile verification and launch your isolated gym workspace in under a minute — no credit card required.",
  },
  {
    icon: Users,
    title: "Members, Plans & Renewals",
    body: "Manage active/expired memberships, GST bills & receipts, leads follow-up, trainer assignments, and daily renewal reminders in one console.",
  },
  {
    icon: ClipboardCheck,
    title: "QR Attendance & Analytics",
    body: "Fast mobile QR check-ins, daily collection summaries, overdue tracking, and branch-level metrics backed by PostgreSQL tenant scoping.",
  },
  {
    icon: ShieldCheck,
    title: "Multi-Branch Isolation & RBAC",
    body: "Strict account & gym isolation, owner/manager/staff permissions, audit logs, and private signed document storage with zero cross-tenant leakage.",
  },
  {
    icon: Building2,
    title: "Custom Gym Slug & Public Booking",
    body: "Provision a dedicated workspace slug automatically and publish trial bookings safely within your branch capacity limits.",
  },
  {
    icon: CreditCard,
    title: "Transparent UPI Subscription Billing",
    body: "When your 48-hour trial ends, choose Starter, Growth, or Pro and pay directly via UPI + UTR verification without forced auto-debit.",
  },
] as const;

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Create isolated workspace",
    body: "Register with Google or email + Turnstile check. GymOS creates your tenant account and custom gym booking slug automatically.",
  },
  {
    step: "02",
    title: "Run live ops for 48 hours",
    body: "Onboard members, scan QR check-ins, track overdue renewals, and issue GST receipts across up to 5 locations.",
  },
  {
    step: "03",
    title: "Upgrade only when ready",
    body: "Pick Starter (₹999), Growth (₹1,999), or Pro (₹3,499) via direct UPI + UTR review. No auto-debit; your records stay readable.",
  },
] as const;

const PLAN_HIGHLIGHTS = [
  {
    name: "Starter",
    price: "₹999",
    limit: "1 location · Up to 150 active members",
    popular: false,
  },
  {
    name: "Growth",
    price: "₹1,999",
    limit: "1 location · Up to 500 members · Leads & RBAC",
    popular: true,
  },
  {
    name: "Pro",
    price: "₹3,499",
    limit: "Up to 5 locations · Unlimited members · Owner analytics",
    popular: false,
  },
] as const;

export default async function HomePage() {
  const session = await auth().catch(() => null);
  const isAuthenticated = Boolean(session?.user?.id);

  return (
    <PublicSiteChrome isAuthenticated={isAuthenticated}>
      <section className="relative overflow-hidden border-b border-slate-800/80">
        <div className="pointer-events-none absolute inset-x-0 -top-24 h-72 bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.16),transparent_65%)]" />
        <div className="relative mx-auto max-w-6xl px-4 sm:px-6 py-14 md:py-20 lg:py-24">
          <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
                <span>Self-Service Multi-Tenant Gym SaaS</span>
                <span aria-hidden="true">•</span>
                <span>48-Hour Free Trial</span>
              </div>

              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.12]">
                Run every branch, member, payment, and trainer from one GymOS workspace.
              </h1>

              <p className="text-base sm:text-lg text-slate-300 leading-relaxed">
                Built for Indian gyms and multi-location fitness studios. Create your account independently, get 48 hours of unrestricted access across up to 5 locations, and upgrade only when ready.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {isAuthenticated ? (
                  <Link
                    href="/dashboard"
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
                  >
                    Open GymOS Dashboard
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                ) : (
                  <Link
                    href="/signup"
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
                  >
                    Start 48-Hour Free Trial
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                )}
                <Link
                  href="/pricing"
                  className="rounded-lg border border-slate-700 px-5 py-3 text-sm font-semibold text-slate-200 hover:bg-slate-900 hover:border-slate-600 transition-colors"
                >
                  View Plans & Pricing
                </Link>
                <Link
                  href="/features"
                  className="rounded-lg px-3 py-3 text-sm font-medium text-slate-300 hover:text-white transition-colors"
                >
                  Explore Features →
                </Link>
              </div>

              <ul className="grid sm:grid-cols-3 gap-3 pt-3 text-xs text-slate-300 border-t border-slate-800/80">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>No credit card for trial</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>Isolated tenant DB scope</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>Readable data post-expiry</span>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 sm:p-6 shadow-2xl shadow-black/40 space-y-5">
                <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-4">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Workspace Console Preview
                    </span>
                  </div>
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                    48h Pro Trial
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-1">
                    <div className="flex items-center justify-between text-slate-400">
                      <span className="text-[11px] font-medium">Branches</span>
                      <Building2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    </div>
                    <p className="text-lg font-bold text-white">Up to 5</p>
                    <p className="text-[11px] text-slate-400">Scoped RBAC</p>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-1">
                    <div className="flex items-center justify-between text-slate-400">
                      <span className="text-[11px] font-medium">Check-ins</span>
                      <QrCode className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    </div>
                    <p className="text-lg font-bold text-white">Live QR</p>
                    <p className="text-[11px] text-slate-400">Instant log</p>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-1">
                    <div className="flex items-center justify-between text-slate-400">
                      <span className="text-[11px] font-medium">Billing</span>
                      <ReceiptIndianRupee className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    </div>
                    <p className="text-lg font-bold text-white">GST + UPI</p>
                    <p className="text-[11px] text-slate-400">UTR verified</p>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">Included in every workspace</span>
                    <span className="text-emerald-400 font-medium">Zero setup fees</span>
                  </div>
                  <div className="space-y-2.5 text-xs text-slate-300">
                    <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2">
                      <span>Member validity, renewals & overdue list</span>
                      <span className="text-emerald-300 font-medium">Active</span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2">
                      <span>Private document vault (short-lived URLs)</span>
                      <span className="text-emerald-300 font-medium">Encrypted</span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2">
                      <span>Public trial booking link (/book/your-slug)</span>
                      <span className="text-emerald-300 font-medium">Ready</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-b border-slate-800/80 bg-slate-950">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-14">
          <div className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="max-w-xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                How GymOS Works
              </p>
              <h2 className="mt-1.5 text-2xl font-bold text-white">
                From signup to branch operations in three clear steps
              </h2>
            </div>
            <Link
              href="/features"
              className="text-sm font-medium text-emerald-400 hover:text-emerald-300 transition-colors"
            >
              See full feature breakdown →
            </Link>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            {WORKFLOW_STEPS.map((item) => (
              <div
                key={item.step}
                className="rounded-xl border border-slate-800 bg-slate-900/40 p-6 space-y-3"
              >
                <span className="inline-flex items-center rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-mono font-semibold text-emerald-300">
                  Step {item.step}
                </span>
                <h3 className="text-base font-semibold text-white">{item.title}</h3>
                <p className="text-sm text-slate-400 leading-relaxed">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-slate-800/80 bg-slate-900/35">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16">
          <div className="mb-10 max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Built for Gym Operations
            </p>
            <h2 className="mt-1.5 text-2xl font-bold text-white">
              Everything needed to operate modern gyms
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              Every workspace ships with tenant-isolated storage, audit logging, role-based access, and instant billing continuity.
            </p>
          </div>
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {PILLARS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-xl border border-slate-800 bg-slate-950/90 p-6 space-y-3 hover:border-emerald-500/40 transition-colors"
                >
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-emerald-400">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-base font-semibold text-white">{item.title}</h3>
                  <p className="text-sm text-slate-400 leading-relaxed">{item.body}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="bg-slate-950">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16 space-y-12">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="max-w-xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                Simple Monthly INR Pricing
              </p>
              <h2 className="mt-1.5 text-2xl font-bold text-white">
                Predictable plans after your 48-hour trial
              </h2>
            </div>
            <Link
              href="/pricing"
              className="text-sm font-medium text-emerald-400 hover:text-emerald-300 transition-colors"
            >
              Compare all plan features →
            </Link>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            {PLAN_HIGHLIGHTS.map((plan) => (
              <div
                key={plan.name}
                className={`rounded-xl border p-6 flex flex-col justify-between gap-4 ${
                  plan.popular
                    ? "border-emerald-500/60 bg-slate-900/80"
                    : "border-slate-800 bg-slate-900/40"
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold text-white">{plan.name}</h3>
                    {plan.popular && (
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                        Popular
                      </span>
                    )}
                  </div>
                  <p className="text-2xl font-bold text-white">
                    {plan.price}
                    <span className="text-xs font-normal text-slate-400"> / 30 days</span>
                  </p>
                  <p className="text-xs text-slate-400">{plan.limit}</p>
                </div>
                <Link
                  href={isAuthenticated ? "/dashboard/billing" : "/signup"}
                  className={`inline-flex items-center justify-center rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                    plan.popular
                      ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                      : "border border-slate-700 text-slate-200 hover:bg-slate-900"
                  }`}
                >
                  {isAuthenticated ? "Manage in Billing" : "Try Free for 48 Hours"}
                </Link>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <h2 className="text-xl sm:text-2xl font-bold text-white">
                Ready to organize your gym branches in one workspace?
              </h2>
              <p className="text-sm text-slate-300">
                Launch your isolated GymOS trial now with Google or email verification, or reach out for migration support.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href={isAuthenticated ? "/dashboard" : "/signup"}
                className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
              >
                {isAuthenticated ? "Go to Dashboard" : "Start 48-Hour Trial"}
              </Link>
              <Link
                href="/contact"
                className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-900 transition-colors"
              >
                Contact Support
              </Link>
            </div>
          </div>
        </div>
      </section>
    </PublicSiteChrome>
  );
}
