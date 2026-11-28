import Link from "next/link";
import { APP_NAME } from "@/lib/site-config";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal/content";
import { Dumbbell, Mail } from "lucide-react";
import { PublicHeader } from "@/components/public/public-header";

type PublicSiteChromeProps = {
  children: React.ReactNode;
  isAuthenticated?: boolean;
};

const FOOTER_LINKS = [
  {
    heading: "Product",
    links: [
      { href: "/features", label: "Features" },
      { href: "/pricing", label: "Pricing" },
      { href: "/contact", label: "Support" },
    ],
  },
  {
    heading: "Company",
    links: [
      { href: "/privacy", label: "Privacy policy" },
      { href: "/terms", label: "Terms of service" },
      { href: "/login", label: "Owner sign in" },
    ],
  },
] as const;

export function PublicSiteChrome({
  children,
  isAuthenticated = false,
}: PublicSiteChromeProps) {
  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-background text-foreground antialiased selection:bg-emerald-400/25 selection:text-emerald-900 dark:selection:text-emerald-50">
      {/* Ambient backdrop — soft in light, deep aurora in dark */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="animate-aurora absolute -top-48 left-1/2 h-[36rem] w-[36rem] -translate-x-1/2 rounded-full bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.16),transparent_65%)] blur-2xl dark:bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.3),transparent_62%)]" />
        <div className="animate-aurora absolute -top-24 right-[-10rem] h-[24rem] w-[24rem] rounded-full bg-[radial-gradient(circle_at_center,rgba(56,189,248,0.12),transparent_68%)] blur-2xl [animation-delay:-6s] dark:bg-[radial-gradient(circle_at_center,rgba(56,189,248,0.2),transparent_65%)]" />
        <div className="grid-veil absolute inset-x-0 top-0 h-[34rem] opacity-40 dark:opacity-70" />
      </div>

      <div className="relative z-10 flex min-h-screen flex-col">
        <PublicHeader isAuthenticated={isAuthenticated} />

        <main className="flex-1">{children}</main>

        <footer className="mt-24 border-t border-border">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-14">
            <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-6">
                <Link href="/" className="inline-flex items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-[#04120c] shadow-sm shadow-emerald-600/20">
                    <Dumbbell className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="text-[15px] font-semibold text-foreground">{APP_NAME}</span>
                </Link>
                <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
                  Gym management for single clubs and multi-branch studios across India. Start with
                  a 48-hour trial — no card required.
                </p>
                <a
                  href={`mailto:${LEGAL_CONTACT_EMAIL}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                >
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  {LEGAL_CONTACT_EMAIL}
                </a>
              </div>

              {FOOTER_LINKS.map((group) => (
                <div key={group.heading} className="space-y-3 lg:col-span-3">
                  <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                    {group.heading}
                  </h3>
                  <ul className="space-y-2.5 text-[13px] text-muted-foreground">
                    {group.links.map((link) => (
                      <li key={`${group.heading}-${link.label}`}>
                        <Link
                          href={link.href}
                          className="transition-colors hover:text-foreground"
                        >
                          {link.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <div className="mt-10 flex flex-col items-start justify-between gap-2 border-t border-border pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center">
              <p>
                © {new Date().getFullYear()} {APP_NAME}. All rights reserved.
              </p>
              <p>UPI billing without auto-debit · Data stays readable after expiry.</p>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
