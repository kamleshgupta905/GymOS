import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Building2,
  Check,
  Clock,
  CreditCard,
  Dumbbell,
  Globe,
  QrCode,
  ReceiptIndianRupee,
  ShieldCheck,
  Users,
} from "lucide-react";
import { PublicSiteChrome } from "@/components/public/PublicSiteChrome";
import { Reveal } from "@/components/marketing/reveal";
import { Counter } from "@/components/marketing/counter";

export const dynamic = "force-static";

const HERO_STATS = [
  { to: 48, suffix: "h", label: "Full-access trial" },
  { to: 5, label: "Branch locations" },
  { to: 0, prefix: "₹", label: "Setup fee" },
  { to: 100, suffix: "%", label: "Tenant isolated" },
] as const;

const BENTO = [
  {
    icon: Users,
    title: "Members & renewals",
    body: "Every membership, plan and expiry date in one searchable list, with automatic Active / Expired status.",
    span: "lg:col-span-3",
  },
  {
    icon: QrCode,
    title: "QR attendance",
    body: "Members scan once at the door. Check-ins, footfall and branch metrics update instantly.",
    span: "lg:col-span-3",
  },
  {
    icon: ReceiptIndianRupee,
    title: "GST bills & receipts",
    body: "Compliant invoices and printable receipts in seconds — no spreadsheets, no re-typing.",
    span: "lg:col-span-2",
  },
  {
    icon: BarChart3,
    title: "Collections overview",
    body: "Today's collection, overdue tracking and month-by-month revenue without manual tallying.",
    span: "lg:col-span-2",
  },
  {
    icon: ShieldCheck,
    title: "Multi-branch isolation",
    body: "Strict gym scoping, owner / manager / staff permissions and a private document vault.",
    span: "lg:col-span-2",
  },
] as const;

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Create your workspace",
    body: "Register with Google or email in under a minute. Your isolated workspace and booking link are created instantly.",
  },
  {
    step: "02",
    title: "Run live operations",
    body: "Onboard members, scan QR check-ins, issue GST receipts and clear renewals across up to five locations.",
  },
  {
    step: "03",
    title: "Upgrade only when ready",
    body: "Pick Starter, Growth or Pro via direct UPI. No auto-debit, and your records stay readable if you pause.",
  },
] as const;

const PLANS = [
  {
    name: "Starter",
    price: "₹999",
    limit: "1 location · 150 active members",
    features: ["QR attendance", "Digital receipts", "Renewal reminders"],
    popular: false,
  },
  {
    name: "Growth",
    price: "₹1,999",
    limit: "1 location · 500 active members",
    features: ["Everything in Starter", "Leads & overdue tracking", "Staff roles + document vault"],
    popular: true,
  },
  {
    name: "Pro",
    price: "₹3,499",
    limit: "5 locations · unlimited members",
    features: ["Everything in Growth", "Cross-branch analytics", "Priority support"],
    popular: false,
  },
] as const;

const FLOOR_NOTES = [
  {
    icon: QrCode,
    title: "Front desk, without the queue",
    body: "Members check themselves in, so staff spend their time on people instead of registers.",
  },
  {
    icon: CreditCard,
    title: "Collections you can trust",
    body: "Every receipt, renewal and due amount reconciles automatically at closing time.",
  },
  {
    icon: Globe,
    title: "Every branch in one view",
    body: "Compare footfall and revenue across locations without exporting a single sheet.",
  },
] as const;

function ConsolePreview() {
  return (
    <div className="relative mx-auto w-full max-w-md lg:max-w-none">
      <div className="animate-float">
        <div className="tile rounded-[28px] p-2.5 shadow-[0_30px_70px_-40px_rgba(16,24,40,0.45)] dark:shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)]">
          <div className="rounded-[20px] border border-border bg-card p-5 dark:border-white/[0.06] dark:bg-[#0a0c10]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  Live workspace
                </span>
              </div>
              <span className="rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-[10px] font-semibold text-primary">
                Trial · 48h
              </span>
            </div>

            <div className="mt-5 flex items-end justify-between">
              <div>
                <p className="text-[11px] font-medium text-muted-foreground">
                  Today&apos;s collection
                </p>
                <p className="mt-1 text-3xl font-semibold tracking-tight text-foreground">
                  ₹24,600
                </p>
              </div>
              <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                +12.4%
              </span>
            </div>

            <div className="mt-5 flex h-24 items-end gap-1.5">
              {[38, 52, 34, 68, 48, 82, 60, 92, 72, 100, 66, 84].map((height, index) => (
                <div
                  key={index}
                  className="animate-bar flex-1 rounded-t-[3px] bg-gradient-to-t from-emerald-500/15 to-emerald-500/80 dark:from-emerald-500/25 dark:to-emerald-400/90"
                  style={{ height: `${height}%`, animationDelay: `${index * 60}ms` }}
                />
              ))}
            </div>

            <div className="mt-5 space-y-2">
              {[
                { name: "Aarav Mehta", plan: "Quarterly · Elite", amount: "₹4,200" },
                { name: "Ishita Rao", plan: "Monthly · Pro", amount: "₹1,800" },
                { name: "Kabir Shah", plan: "Annual · Growth", amount: "₹9,600" },
              ].map((row) => (
                <div
                  key={row.name}
                  className="flex items-center justify-between rounded-xl border border-border bg-muted/50 px-3 py-2.5 dark:border-white/[0.05] dark:bg-white/[0.02]"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-foreground/[0.06] text-[10px] font-semibold text-foreground/70 dark:bg-white/[0.06] dark:text-white/60">
                      {row.name.charAt(0)}
                    </span>
                    <div className="leading-tight">
                      <p className="text-[12px] font-medium text-foreground">{row.name}</p>
                      <p className="text-[10px] text-muted-foreground">{row.plan}</p>
                    </div>
                  </div>
                  <span className="text-[12px] font-semibold text-emerald-600 dark:text-emerald-300">
                    {row.amount}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="animate-float absolute -left-4 top-1/3 hidden rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-lg sm:block dark:border-white/10 dark:bg-[#0b0d12]/95 dark:shadow-xl [animation-delay:-2.5s]">
        <div className="flex items-center gap-2">
          <span className="animate-pulse-ring flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500/15">
            <QrCode className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-300" />
          </span>
          <div className="leading-tight">
            <p className="text-[11px] font-semibold text-foreground">Check-in verified</p>
            <p className="text-[10px] text-muted-foreground">just now</p>
          </div>
        </div>
      </div>

      <div className="animate-float absolute -right-3 bottom-10 hidden rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-lg sm:block dark:border-white/10 dark:bg-[#0b0d12]/95 dark:shadow-xl [animation-delay:-4s]">
        <div className="flex items-center gap-2">
          <ReceiptIndianRupee className="h-4 w-4 text-emerald-600 dark:text-emerald-300" />
          <div className="leading-tight">
            <p className="text-[11px] font-semibold text-foreground">GST receipt sent</p>
            <p className="text-[10px] text-muted-foreground">WhatsApp · ₹0 fees</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <PublicSiteChrome>
      {/* ---------------- Hero ---------------- */}
      <section className="relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-32 top-8 hidden h-[30rem] w-[30rem] rounded-full bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.18),transparent_65%)] blur-3xl lg:block dark:bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.28),transparent_62%)]"
        />
        <div className="relative mx-auto max-w-6xl px-4 pb-16 pt-14 sm:px-6 md:pt-20">
          <div className="grid items-center gap-14 lg:grid-cols-12 lg:gap-10">
            <div className="lg:col-span-6">
              <div className="animate-fade inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-[12px] font-medium text-muted-foreground shadow-sm">
                <Clock className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                48-hour free trial
                <span className="h-3 w-px bg-border" aria-hidden="true" />
                No card required
              </div>

              <h1 className="animate-rise mt-6 text-balance text-[2.75rem] font-semibold leading-[1.02] tracking-[-0.035em] text-foreground sm:text-[3.6rem] lg:text-[4.05rem] [animation-delay:80ms]">
                Every branch, member and rupee.
                <span className="headline-gradient mt-1 block">One calm workspace.</span>
              </h1>

              <p className="animate-rise mt-6 max-w-xl text-pretty text-[15px] leading-relaxed text-muted-foreground sm:text-[17px] [animation-delay:160ms]">
                GymOS replaces the register, the spreadsheet and the WhatsApp reminders with one
                beautifully simple console — built for Indian gyms and multi-location studios.
              </p>

              <div className="animate-rise mt-9 flex flex-wrap items-center gap-3 [animation-delay:240ms]">
                <Link
                  href="/signup"
                  className="group shine-on-hover inline-flex items-center gap-2 rounded-full bg-foreground px-6 py-3.5 text-[14px] font-semibold text-background shadow-lg shadow-foreground/10 transition-all duration-300 hover:-translate-y-0.5"
                >
                  Start 48-hour trial
                  <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
                </Link>
                <Link
                  href="/pricing"
                  className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-6 py-3.5 text-[14px] font-semibold text-foreground transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/40"
                >
                  See pricing
                </Link>
              </div>

              <div className="animate-rise mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-[12.5px] text-muted-foreground [animation-delay:320ms]">
                {["No credit card", "Live in under a minute", "Data stays readable"].map((item) => (
                  <span key={item} className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    {item}
                  </span>
                ))}
              </div>
            </div>

            <div className="animate-rise lg:col-span-6 [animation-delay:200ms]">
              <ConsolePreview />
            </div>
          </div>

          {/* Hero photograph */}
          <Reveal className="mt-16">
            <figure className="frame group relative">
              <div className="relative aspect-[16/11] overflow-hidden sm:aspect-[21/9]">
                <Image
                  src="/images/hero-gym.jpg"
                  alt="A modern gym floor with dumbbell racks, warm oak flooring and soft daylight"
                  fill
                  sizes="(min-width: 1152px) 1152px, 100vw"
                  priority
                  className="object-cover object-center transition-transform duration-[1400ms] ease-out group-hover:scale-[1.04]"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-[#04120c]/90 via-[#04120c]/35 to-transparent"
                />
                <figcaption className="absolute inset-x-0 bottom-0 flex flex-col gap-5 p-6 sm:flex-row sm:items-end sm:justify-between sm:p-8">
                  <div className="max-w-md">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-300">
                      Built on real gym floors
                    </p>
                    <p className="mt-2 text-pretty text-[15px] leading-relaxed text-white/85">
                      From a single studio to five branches — the same calm console at the front
                      desk, on the owner&rsquo;s phone and at the door.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {["QR check-in", "GST receipts", "UPI billing", "Multi-branch"].map((chip) => (
                      <span
                        key={chip}
                        className="rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[11.5px] font-medium text-white backdrop-blur"
                      >
                        {chip}
                      </span>
                    ))}
                  </div>
                </figcaption>
              </div>
            </figure>
          </Reveal>

          {/* Animated counters */}
          <Reveal className="mt-6">
            <dl className="tile grid grid-cols-2 gap-px overflow-hidden bg-border sm:grid-cols-4">
              {HERO_STATS.map((stat) => (
                <div key={stat.label} className="bg-card px-6 py-7 text-center dark:bg-transparent">
                  <dt className="sr-only">{stat.label}</dt>
                  <dd>
                    <Counter
                      to={stat.to}
                      prefix={"prefix" in stat ? stat.prefix : ""}
                      suffix={"suffix" in stat ? stat.suffix : ""}
                      className="block text-3xl font-semibold tracking-tight text-foreground"
                    />
                    <span className="mt-1.5 block text-[11.5px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                      {stat.label}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          </Reveal>
        </div>
      </section>

      {/* ---------------- Feature bento ---------------- */}
      <section className="relative mx-auto max-w-6xl px-4 py-20 sm:px-6 md:py-28">
        <Reveal>
          <div className="max-w-2xl">
            <p className="eyebrow">Everything included</p>
            <h2 className="mt-3 text-balance text-3xl font-semibold tracking-[-0.02em] text-foreground sm:text-[2.6rem]">
              Built for the way a gym actually runs.
            </h2>
            <p className="mt-4 text-pretty text-[15px] leading-relaxed text-muted-foreground">
              No modules to bolt on later. Every workspace ships with tenant-isolated storage, audit
              logging, role-based access and billing continuity.
            </p>
          </div>
        </Reveal>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {BENTO.map((item, index) => {
            const Icon = item.icon;
            return (
              <Reveal key={item.title} delay={index * 70} className={item.span}>
                <div className="group tile tile-hover h-full p-6">
                  <span className="icon-chip">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-5 text-[15px] font-semibold text-foreground">{item.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
                    {item.body}
                  </p>
                </div>
              </Reveal>
            );
          })}
        </div>
      </section>

      {/* ---------------- Showcase ---------------- */}
      <section id="inside" className="relative mx-auto max-w-6xl px-4 pb-20 sm:px-6 md:pb-28">
        <Reveal>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-xl">
              <p className="eyebrow">Inside the product</p>
              <h2 className="mt-3 text-balance text-3xl font-semibold tracking-[-0.02em] text-foreground sm:text-[2.4rem]">
                Built for the floor, not the spreadsheet.
              </h2>
            </div>
            <Link
              href="/features"
              className="group inline-flex items-center gap-1.5 text-[13.5px] font-medium text-primary transition-colors hover:opacity-80"
            >
              Full feature breakdown
              <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5" />
            </Link>
          </div>
        </Reveal>

        <div className="mt-10 grid gap-4 lg:grid-cols-12">
          <Reveal className="lg:col-span-7">
            <figure className="frame group h-full">
              <div className="relative aspect-[16/10] overflow-hidden">
                <Image
                  src="/images/gym-floor.jpg"
                  alt="A modern gym floor with weight racks and natural light"
                  width={1392}
                  height={752}
                  sizes="(min-width: 1024px) 58vw, 100vw"
                  className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                  priority
                />
              </div>
            </figure>
          </Reveal>

          <div className="grid gap-4 lg:col-span-5">
            <Reveal delay={90}>
              <figure className="frame group">
                <div className="relative aspect-[4/3] overflow-hidden">
                  <Image
                    src="/images/gym-front-desk.jpg"
                    alt="A calm gym reception desk with a check-in tablet"
                    width={1184}
                    height={880}
                    sizes="(min-width: 1024px) 40vw, 100vw"
                    className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                  />
                </div>
              </figure>
            </Reveal>
            <Reveal delay={160}>
              <figure className="frame group">
                <div className="relative aspect-[4/3] overflow-hidden">
                  <Image
                    src="/images/gym-training.jpg"
                    alt="A trainer coaching a member on a cable machine"
                    width={880}
                    height={1184}
                    sizes="(min-width: 1024px) 40vw, 100vw"
                    className="h-full w-full object-cover object-[center_30%] transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                  />
                </div>
              </figure>
            </Reveal>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {FLOOR_NOTES.map((note, index) => {
            const Icon = note.icon;
            return (
              <Reveal key={note.title} delay={index * 80}>
                <div className="group tile tile-hover h-full p-5">
                  <span className="icon-chip h-9 w-9 rounded-xl">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-[14px] font-semibold text-foreground">{note.title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                    {note.body}
                  </p>
                </div>
              </Reveal>
            );
          })}
        </div>
      </section>

      {/* ---------------- Steps ---------------- */}
      <section className="relative mx-auto max-w-6xl px-4 pb-20 sm:px-6 md:pb-28">
        <div className="tile-flat p-8 sm:p-12">
          <Reveal>
            <div className="max-w-xl">
              <p className="eyebrow">How it works</p>
              <h2 className="mt-3 text-balance text-3xl font-semibold tracking-[-0.02em] text-foreground">
                Live operations in three steps.
              </h2>
            </div>
          </Reveal>

          <div className="relative mt-10 grid gap-8 md:grid-cols-3">
            <div
              aria-hidden="true"
              className="absolute left-0 right-0 top-5 hidden h-px bg-gradient-to-r from-transparent via-border to-transparent md:block"
            />
            {WORKFLOW_STEPS.map((item, index) => (
              <Reveal key={item.step} delay={index * 110}>
                <div className="relative">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-primary/25 bg-card text-[12px] font-semibold text-primary shadow-sm">
                    {item.step}
                  </span>
                  <h3 className="mt-5 text-[15px] font-semibold text-foreground">{item.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
                    {item.body}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Pricing ---------------- */}
      <section className="relative mx-auto max-w-6xl px-4 pb-20 sm:px-6 md:pb-24">
        <Reveal>
          <div className="max-w-2xl">
            <p className="eyebrow">Pricing</p>
            <h2 className="mt-3 text-balance text-3xl font-semibold tracking-[-0.02em] text-foreground sm:text-[2.6rem]">
              Simple plans after your free trial.
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">
              Pay directly via UPI when you are ready. No auto-debit, no setup fee, cancel anytime.
            </p>
          </div>
        </Reveal>

        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {PLANS.map((plan, index) => (
            <Reveal key={plan.name} delay={index * 90}>
              <div
                className={`tile tile-hover flex h-full flex-col justify-between p-6 ${
                  plan.popular
                    ? "border-primary/35 bg-gradient-to-b from-primary/[0.06] to-card dark:from-primary/[0.12] dark:to-transparent"
                    : ""
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="text-[15px] font-semibold text-foreground">{plan.name}</h3>
                    {plan.popular && (
                      <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-primary">
                        Most popular
                      </span>
                    )}
                  </div>
                  <p className="mt-4 flex items-baseline gap-1">
                    <span className="text-[2rem] font-semibold tracking-tight text-foreground">
                      {plan.price}
                    </span>
                    <span className="text-[12px] text-muted-foreground">/ 30 days</span>
                  </p>
                  <p className="mt-1.5 text-[12.5px] text-muted-foreground">{plan.limit}</p>

                  <ul className="mt-6 space-y-2.5">
                    {plan.features.map((feature) => (
                      <li
                        key={feature}
                        className="flex items-start gap-2 text-[13px] text-muted-foreground"
                      >
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        {feature}
                      </li>
                    ))}
                  </ul>
                </div>

                <Link
                  href="/signup"
                  className={`mt-7 inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-semibold transition-all duration-300 ${
                    plan.popular
                      ? "bg-primary text-primary-foreground hover:opacity-90"
                      : "border border-border text-foreground hover:border-primary/40"
                  }`}
                >
                  Try free for 48 hours
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ---------------- Quote ---------------- */}
      <section className="relative mx-auto max-w-4xl px-4 sm:px-6">
        <Reveal>
          <figure className="tile px-6 py-8 text-center sm:px-12">
            <blockquote className="text-pretty text-[15px] leading-relaxed text-foreground sm:text-[17px]">
              &ldquo;Renewals, QR check-ins and monthly collections across three branches — finally
              in one place. Our front desk stopped keeping a register within a week.&rdquo;
            </blockquote>
            <figcaption className="mt-5 flex items-center justify-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-[12px] font-bold text-primary">
                RS
              </span>
              <span className="text-left leading-tight">
                <span className="block text-[12.5px] font-medium text-foreground">
                  Rajesh Sharma
                </span>
                <span className="block text-[11.5px] text-muted-foreground">
                  FitZone Gym, Mumbai
                </span>
              </span>
            </figcaption>
          </figure>
        </Reveal>
      </section>

      {/* ---------------- Final CTA ---------------- */}
      <section className="relative mx-auto mt-20 max-w-6xl px-4 sm:px-6">
        <Reveal>
          <div className="relative overflow-hidden rounded-[32px] border border-border bg-card px-6 py-14 text-center shadow-sm sm:px-12 md:py-20 dark:border-white/[0.08] dark:bg-[#0a0c10] dark:shadow-none">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(16,185,129,0.14),transparent_62%)] dark:bg-[radial-gradient(ellipse_at_50%_0%,rgba(16,185,129,0.22),transparent_60%)]"
            />
            <div className="relative mx-auto max-w-2xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-background/70 px-3 py-1.5 text-[12px] font-medium text-muted-foreground">
                <Clock className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Takes under a minute
              </span>
              <h2 className="mt-6 text-balance text-3xl font-semibold tracking-[-0.02em] text-foreground sm:text-[2.7rem]">
                Ready to run your gym from one place?
              </h2>
              <p className="mt-4 text-pretty text-[15px] leading-relaxed text-muted-foreground">
                Launch your isolated workspace now, or reach out and we will help you migrate from
                your current system.
              </p>
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <Link
                  href="/signup"
                  className="group inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3.5 text-[14px] font-semibold text-primary-foreground shadow-lg shadow-primary/20 transition-all duration-300 hover:-translate-y-0.5 hover:opacity-90"
                >
                  Start 48-hour trial
                  <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
                </Link>
                <Link
                  href="/contact"
                  className="inline-flex items-center gap-2 rounded-full border border-border px-6 py-3.5 text-[14px] font-semibold text-foreground transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/40"
                >
                  Talk to us
                </Link>
              </div>
              <div className="mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[12px] text-muted-foreground">
                {[
                  { icon: Dumbbell, label: "Built for gyms" },
                  { icon: Building2, label: "Multi-branch ready" },
                  { icon: Globe, label: "Made in India" },
                  { icon: CreditCard, label: "UPI billing" },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <span key={item.label} className="inline-flex items-center gap-1.5">
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {item.label}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        </Reveal>
      </section>
    </PublicSiteChrome>
  );
}
