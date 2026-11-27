import Link from "next/link";
import { auth } from "@/lib/auth";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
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
];

export default async function HomePage() {
  const session = await auth().catch(() => null);
  const isAuthenticated = Boolean(session?.user?.id);

  return (
    <PublicSiteChrome isAuthenticated={isAuthenticated}>
      <section className="mx-auto max-w-6xl px-4 sm:px-6 py-16 md:py-24">
        <div className="max-w-3xl space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <span>Self-Service Multi-Tenant Gym SaaS</span>
            <span aria-hidden="true">•</span>
            <span>48-Hour Free Trial</span>
          </div>

          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-white">
            Run every branch, member, payment, and trainer from one GymOS workspace.
          </h1>

          <p className="text-base sm:text-lg text-slate-300 leading-relaxed">
            Built for Indian gyms and multi-location fitness studios. Create your account independently, get 48 hours of unrestricted access across up to 5 locations, and upgrade only when ready.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            {isAuthenticated ? (
              <Link
                href="/dashboard"
                className="rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
              >
                Open GymOS Dashboard
              </Link>
            ) : (
              <Link
                href="/signup"
                className="rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
              >
                Start 48-Hour Free Trial
              </Link>
            )}
            <Link
              href="/pricing"
              className="rounded-lg border border-slate-700 px-5 py-3 text-sm font-semibold text-slate-200 hover:bg-slate-900 transition-colors"
            >
              View Plans & Pricing
            </Link>
            <Link
              href="/features"
              className="rounded-lg px-4 py-3 text-sm font-medium text-slate-300 hover:text-white"
            >
              Explore Features →
            </Link>
          </div>

          <ul className="grid sm:grid-cols-3 gap-3 pt-4 text-xs text-slate-300">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>No credit card for trial</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>Instant isolated tenant database scope</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>Your gym data remains readable after expiry</span>
            </li>
          </ul>
        </div>
      </section>

      <section className="border-t border-slate-800 bg-slate-900/40">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16">
          <div className="mb-10 max-w-2xl">
            <h2 className="text-2xl font-bold text-white">Everything needed to operate modern gyms</h2>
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
                  className="rounded-xl border border-slate-800 bg-slate-950 p-6 space-y-3"
                >
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-emerald-400">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-semibold text-white">{item.title}</h3>
                  <p className="text-sm text-slate-400 leading-relaxed">{item.body}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </PublicSiteChrome>
  );
}
