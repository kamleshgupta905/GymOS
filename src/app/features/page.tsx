import Link from "next/link";
import { auth } from "@/lib/auth";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";

const FEATURE_GROUPS = [
  {
    heading: "Tenant Isolation & Security",
    points: [
      "PostgreSQL tenant-scoped queries across accounts, gyms, members, and payments.",
      "Role-based permissions for Owners, Managers, Trainers, and Staff.",
      "Private Supabase Storage vault for gym logos, member photos, and payment proofs via short-lived signed URLs.",
      "Complete audit log history and security protections (Turnstile CAPTCHA, strict rate limits, strict Zod validation).",
    ],
  },
  {
    heading: "Day-to-Day Gym Operations",
    points: [
      "Member directory with automated Active / Expired validity evaluation.",
      "Flexible gym membership plans, GST invoicing, bills & printable receipts.",
      "QR check-in attendance tracking, class scheduling, and trainer rosters.",
      "Leads follow-up inbox, overdue collection tracking, and daily financial summaries.",
    ],
  },
  {
    heading: "Self-Service SaaS Lifecycle",
    points: [
      "48-hour full-feature trial automatically provisioned on signup with zero card entry.",
      "Real-time trial countdown banner and guided 7-step workspace setup checklist.",
      "Server-authoritative PostgreSQL NOW() expiry checks — data stays readable if trial ends.",
      "Transparent UPI intent/QR billing with UTR reference + manual Super Admin verification.",
    ],
  },
];

export default async function FeaturesPage() {
  const session = await auth().catch(() => null);

  return (
    <PublicSiteChrome isAuthenticated={Boolean(session?.user?.id)}>
      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16 space-y-12">
        <div className="max-w-2xl space-y-3">
          <h1 className="text-3xl sm:text-4xl font-bold text-white">GymOS Platform Features</h1>
          <p className="text-slate-300">
            Designed for single-branch fitness clubs and scaling multi-location gym brands across India.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          {FEATURE_GROUPS.map((group) => (
            <section
              key={group.heading}
              className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 space-y-4"
            >
              <h2 className="text-lg font-semibold text-white">{group.heading}</h2>
              <ul className="space-y-3 text-sm text-slate-300 list-disc pl-5">
                {group.points.map((pt) => (
                  <li key={pt}>{pt}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Try every feature for 48 hours</h2>
            <p className="text-sm text-slate-400">
              Start immediately with your own workspace URL slug and default membership templates.
            </p>
          </div>
          <Link
            href="/signup"
            className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Start 48-Hour Trial
          </Link>
        </div>
      </div>
    </PublicSiteChrome>
  );
}
