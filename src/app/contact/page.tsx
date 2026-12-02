import Link from "next/link";
import { SUPPORT_WHATSAPP_URL } from "@/lib/site-config";
import { auth } from "@/lib/auth";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";
import { Reveal } from "@/components/marketing/reveal";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal/content";
import { ArrowRight, Mail, MessageSquare } from "lucide-react";

export default async function ContactPage() {
  const session = await auth().catch(() => null);
  const isAuthenticated = Boolean(session?.user?.id);

  return (
    <PublicSiteChrome isAuthenticated={isAuthenticated}>
      <div className="mx-auto max-w-4xl px-4 pb-8 pt-14 sm:px-6 md:pt-20">
        <div className="max-w-2xl">
          <p className="eyebrow animate-fade">Support</p>
          <h1 className="animate-rise mt-3 text-balance text-3xl font-semibold leading-[1.08] tracking-[-0.03em] text-foreground sm:text-[2.8rem]">
            We&apos;re here when you need us.
          </h1>
          <p className="animate-rise mt-4 text-pretty text-[15px] leading-relaxed text-muted-foreground [animation-delay:80ms]">
            Activating a subscription, extending an evaluation, or configuring branches — reach us
            directly and a real person will reply.
          </p>
        </div>

        <div className="mt-6 rounded-xl border p-5">
          <p className="font-semibold">GymOS Support</p>
          <a className="mt-2 inline-block text-primary underline" href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer">WhatsApp: +91 93155 15700</a>
          <p className="mt-2"><a className="text-primary underline" href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a></p>
        </div>
        <div className="mt-12 grid gap-4 md:grid-cols-2">
          <Reveal>
            <div className="group tile tile-hover h-full p-6">
              <span className="icon-chip">
                <MessageSquare className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-5 text-[15px] font-semibold text-foreground">
                In-app support tickets
              </h2>
              <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
                Workspace owners and admins can raise priority support requests from their billing
                console — even if the trial has expired.
              </p>
              <Link
                href={isAuthenticated ? "/dashboard/billing#support" : "/login"}
                className="group/btn mt-5 inline-flex items-center gap-1.5 rounded-full bg-foreground px-4 py-2.5 text-[13px] font-semibold text-background transition-all duration-300 hover:opacity-90"
              >
                {isAuthenticated ? "Open support console" : "Sign in to open a ticket"}
                <ArrowRight
                  className="h-3.5 w-3.5 transition-transform duration-300 group-hover/btn:translate-x-0.5"
                  aria-hidden="true"
                />
              </Link>
            </div>
          </Reveal>

          <Reveal delay={90}>
            <div className="tile h-full p-6">
              <span className="icon-chip">
                <Mail className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-5 text-[15px] font-semibold text-foreground">
                Email & legal inquiries
              </h2>
              <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
                For account recovery, DPDP data requests or commercial inquiries, email our team:
              </p>
              <a
                href={`mailto:${LEGAL_CONTACT_EMAIL}`}
                className="mt-4 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 text-[12.5px] font-medium text-primary transition-colors hover:border-primary/40"
              >
                {LEGAL_CONTACT_EMAIL}
              </a>
              <p className="mt-4 text-[11.5px] leading-relaxed text-muted-foreground">
                Subscription verification happens inside your billing console after manual review.
              </p>
            </div>
          </Reveal>
        </div>
      </div>
    </PublicSiteChrome>
  );
}
