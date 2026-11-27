import Link from "next/link";
import { auth } from "@/lib/auth";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal/content";

export default async function ContactPage() {
  const session = await auth().catch(() => null);
  const isAuthenticated = Boolean(session?.user?.id);

  return (
    <PublicSiteChrome isAuthenticated={isAuthenticated}>
      <div className="mx-auto max-w-4xl px-4 sm:px-6 py-16 space-y-10">
        <div className="space-y-3">
          <h1 className="text-3xl font-bold text-white">Contact & Workspace Support</h1>
          <p className="text-slate-300">
            Need help activating your subscription, extending an evaluation period, or configuring branches? Reach us directly.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 space-y-3">
            <h2 className="text-lg font-semibold text-white">In-App Support Tickets</h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Existing workspace owners and admins can raise priority support requests directly from their billing console — even if their trial has expired.
            </p>
            <div className="pt-2">
              <Link
                href={isAuthenticated ? "/dashboard/billing#support" : "/login"}
                className="inline-block rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
              >
                {isAuthenticated ? "Open Support Console" : "Sign in to Open Ticket"}
              </Link>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 space-y-3">
            <h2 className="text-lg font-semibold text-white">Email & Legal Inquiries</h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              For account recovery, DPDP data requests, or commercial inquiries, email our team:
            </p>
            <p className="text-sm font-mono text-emerald-400">{LEGAL_CONTACT_EMAIL}</p>
            <p className="text-xs text-slate-400">
              Note: GymOS subscription verification happens strictly inside your Billing Console after manual Super Admin review.
            </p>
          </div>
        </div>
      </div>
    </PublicSiteChrome>
  );
}
