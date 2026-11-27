import Link from "next/link";
import { APP_NAME, APP_TAGLINE } from "@/lib/site-config";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal/content";
import { Dumbbell, Mail, ShieldCheck } from "lucide-react";

type PublicSiteChromeProps = {
  children: React.ReactNode;
  isAuthenticated?: boolean;
};

const NAV_LINKS = [
  { href: "/features", label: "Features" },
  { href: "/pricing", label: "Pricing" },
  { href: "/contact", label: "Contact" },
  { href: "/privacy", label: "Privacy" },
] as const;

export function PublicSiteChrome({
  children,
  isAuthenticated = false,
}: PublicSiteChromeProps) {
  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100 selection:bg-emerald-500/30 selection:text-emerald-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight group">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-slate-950 shadow-sm shadow-emerald-500/30 group-hover:bg-emerald-400 transition-colors">
              <Dumbbell className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-white">{APP_NAME}</span>
            <span className="hidden lg:inline-flex items-center rounded-full border border-slate-800 bg-slate-900/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-400">
              {APP_TAGLINE}
            </span>
          </Link>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="hover:text-white transition-colors"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2.5">
            {isAuthenticated ? (
              <Link
                href="/dashboard"
                className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
              >
                Open Dashboard
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className="rounded-lg border border-slate-700/80 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-900 hover:border-slate-600 transition-colors"
                >
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
                >
                  Start 48-Hour Trial
                </Link>
              </>
            )}
          </div>
        </div>

        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-slate-800/70 px-4 py-2 flex items-center justify-between gap-4 overflow-x-auto text-xs font-medium text-slate-300"
        >
          {NAV_LINKS.map((item) => (
            <Link key={item.href} href={item.href} className="whitespace-nowrap hover:text-white">
              {item.label}
            </Link>
          ))}
        </nav>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-slate-800/80 bg-slate-950">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-12 lg:py-14">
          <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-4">
              <Link href="/" className="inline-flex items-center gap-2.5 font-semibold tracking-tight text-white">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-slate-950">
                  <Dumbbell className="h-4 w-4" aria-hidden="true" />
                </span>
                <span>{APP_NAME}</span>
              </Link>
              <p className="text-sm text-slate-400 leading-relaxed max-w-sm">
                Multi-tenant gym management SaaS for single clubs and multi-branch fitness studios across India. Start with a 48-hour free trial — no credit card required.
              </p>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/70 px-2.5 py-1 text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  PostgreSQL Tenant Isolated
                </span>
                <a
                  href={`mailto:${LEGAL_CONTACT_EMAIL}`}
                  className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors"
                >
                  <Mail className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  {LEGAL_CONTACT_EMAIL}
                </a>
              </div>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Product
              </h3>
              <ul className="space-y-2.5 text-sm text-slate-400">
                <li>
                  <Link href="/" className="hover:text-white transition-colors">
                    Overview
                  </Link>
                </li>
                <li>
                  <Link href="/features" className="hover:text-white transition-colors">
                    Features
                  </Link>
                </li>
                <li>
                  <Link href="/pricing" className="hover:text-white transition-colors">
                    Pricing
                  </Link>
                </li>
                <li>
                  <Link href={isAuthenticated ? "/dashboard" : "/signup"} className="hover:text-white transition-colors">
                    {isAuthenticated ? "Dashboard" : "Start 48-Hour Trial"}
                  </Link>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-3 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Platform & Plans
              </h3>
              <ul className="space-y-2.5 text-sm text-slate-400">
                <li>
                  <Link href="/features" className="hover:text-white transition-colors">
                    QR Check-ins & GST Receipts
                  </Link>
                </li>
                <li>
                  <Link href="/features" className="hover:text-white transition-colors">
                    Multi-Branch RBAC & Vault
                  </Link>
                </li>
                <li>
                  <Link href="/pricing" className="hover:text-white transition-colors">
                    Starter (₹999) · Growth (₹1,999)
                  </Link>
                </li>
                <li>
                  <Link href="/pricing" className="hover:text-white transition-colors">
                    Pro Multi-Branch (₹3,499)
                  </Link>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-3 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Account & Legal
              </h3>
              <ul className="space-y-2.5 text-sm text-slate-400">
                <li>
                  <Link href={isAuthenticated ? "/dashboard" : "/login"} className="hover:text-white transition-colors">
                    {isAuthenticated ? "Open Workspace" : "Owner & Staff Sign In"}
                  </Link>
                </li>
                <li>
                  <Link href="/contact" className="hover:text-white transition-colors">
                    Contact & Support
                  </Link>
                </li>
                <li>
                  <Link href="/privacy" className="hover:text-white transition-colors">
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link href="/terms" className="hover:text-white transition-colors">
                    Terms of Service
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 pt-6 border-t border-slate-800/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-500">
            <p>
              © {new Date().getFullYear()} {APP_NAME}. All rights reserved.
            </p>
            <p>
              Transparent UPI billing without forced auto-debit · Your gym data stays readable after trial expiry.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
