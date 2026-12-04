"use client";

import { signIn } from "next-auth/react";
import { useSearchParams, useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Dumbbell,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from "lucide-react";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthDivider, OAuthButtons } from "@/components/auth/OAuthButtons";
import { APP_NAME } from "@/lib/site-config";
import { buildAutoGymSlugBase } from "@/lib/tenancy/slug-validation";

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      theme?: "dark" | "light" | "auto";
      callback: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SITE_KEY =
  process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY?.trim() ?? "";

/** The challenge only exists when a site key was inlined at build time. */
const TURNSTILE_CONFIGURED = Boolean(TURNSTILE_SITE_KEY);

function getSafeCallbackUrl(url: string | null): string {
  const defaultUrl = "/dashboard";
  if (!url) return defaultUrl;

  if (
    url.startsWith("/") &&
    !url.startsWith("//") &&
    !url.toLowerCase().startsWith("/\\") &&
    !url.includes(":")
  ) {
    return url;
  }

  return defaultUrl;
}

const FIELD_CLASS =
  "h-11 rounded-xl border-input bg-card pl-10 text-[14px] text-foreground placeholder:text-muted-foreground/70 focus-visible:border-primary/60 focus-visible:ring-primary/20";

function SignupForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const callbackUrl = getSafeCallbackUrl(searchParams.get("callbackUrl"));
  const [name, setName] = useState("");
  const [gymName, setGymName] = useState("");
  const [slug, setSlug] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [ready, setReady] = useState(false);

  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    setReady(true);
    if (!TURNSTILE_SITE_KEY || !turnstileContainerRef.current) return;

    let cancelled = false;

    const mountWidget = () => {
      if (
        cancelled ||
        !window.turnstile ||
        !turnstileContainerRef.current ||
        turnstileWidgetIdRef.current
      ) {
        return;
      }
      turnstileWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        action: "signup",
        theme: "auto",
        callback: (token) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(""),
        "error-callback": () => setTurnstileToken(""),
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]',
      );
      if (existingScript) {
        existingScript.addEventListener("load", mountWidget);
      } else {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.addEventListener("load", mountWidget);
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (turnstileWidgetIdRef.current && window.turnstile) {
        window.turnstile.remove(turnstileWidgetIdRef.current);
        turnstileWidgetIdRef.current = null;
      }
    };
  }, []);

  const resetTurnstile = () => {
    setTurnstileToken("");
    if (turnstileWidgetIdRef.current && window.turnstile) {
      window.turnstile.reset(turnstileWidgetIdRef.current);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    if (!acceptedTerms) {
      setError("Please accept the Terms of Service and Privacy Policy to continue");
      return;
    }

    // Only block on a missing challenge when a widget was actually rendered.
    if (TURNSTILE_CONFIGURED && !turnstileToken) {
      setError("Please complete the security verification check");
      return;
    }

    setIsLoading(true);

    try {
      const payload: Record<string, unknown> = {
        name,
        gymName,
        email,
        password,
        turnstileToken,
        acceptedTerms,
      };
      if (slug.trim()) {
        payload.slug = slug.trim().toLowerCase();
      }

      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        resetTurnstile();
        setError(
          data.error ||
            data.message ||
            "Sign up failed. Please try again.",
        );
        return;
      }

      const result = await signIn("credentials", {
        contactNumber: email,
        password,
        remember: "true",
        redirect: false,
      });

      if (result?.error) {
        router.push(`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
        return;
      }

      router.push(callbackUrl);
        router.refresh();
    } catch {
      resetTurnstile();
      setError("An error occurred. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const suggestedSlug = gymName.trim() ? buildAutoGymSlugBase(gymName) : "iron-peak-gym";

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-background text-foreground">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="animate-aurora absolute -left-32 -top-40 h-[32rem] w-[32rem] rounded-full bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.14),transparent_65%)] blur-3xl dark:bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.24),transparent_62%)]" />
      </div>

      <div className="relative z-10 grid min-h-screen lg:grid-cols-2">
        <div className="flex flex-col">
          <header className="flex items-center justify-between gap-4 p-6">
            <Link
              href="/"
              className="group inline-flex items-center gap-2 rounded-full text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4 transition-transform duration-300 group-hover:-translate-x-0.5" />
              Back to {APP_NAME}
            </Link>
            <ThemeToggle className="h-9 w-9 rounded-full border border-border bg-card text-foreground hover:bg-muted" />
          </header>

          <main className="flex flex-1 items-center justify-center px-6 pb-12">
            <div className="w-full max-w-[440px]">
              <div className="animate-rise text-center">
                <Link href="/" className="inline-flex items-center gap-2.5">
                  <BrandMark size={44} />
                </Link>
                <h1 className="mt-6 text-[1.75rem] font-semibold tracking-[-0.02em] text-foreground">
                  Create your workspace
                </h1>
                <p className="mt-2 text-[14px] text-muted-foreground">
                  48 hours free trial (1 location, up to 10 members). No card, no setup fee.
                </p>
              </div>

              <div className="animate-rise tile mt-8 p-6 shadow-[0_20px_60px_-40px_rgba(16,24,40,0.35)] [animation-delay:80ms] sm:p-7">
                <OAuthButtons callbackUrl={callbackUrl} disabled={isLoading} />
                <p className="mt-2 text-center text-[11px] leading-relaxed text-muted-foreground">
                  Existing owners can continue with Google or GitHub. New gyms should complete the
                  email form below.
                </p>
                <AuthDivider label="or sign up with email" />

                <form method="post" onSubmit={handleSubmit} className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="name" className="text-[12.5px] font-medium text-muted-foreground">
                        Full name
                      </Label>
                      <div className="relative">
                        <User className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          id="name"
                          name="name"
                          autoComplete="name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          required
                          className={FIELD_CLASS}
                          placeholder="Your name"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="gymName" className="text-[12.5px] font-medium text-muted-foreground">
                        Gym name
                      </Label>
                      <div className="relative">
                        <Building2 className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          id="gymName"
                          name="gymName"
                          autoComplete="organization"
                          value={gymName}
                          onChange={(e) => setGymName(e.target.value)}
                          required
                          minLength={2}
                          maxLength={80}
                          className={FIELD_CLASS}
                          placeholder="Iron Peak Fitness"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="slug" className="text-[12.5px] font-medium text-muted-foreground">
                      Workspace URL <span className="text-muted-foreground/70">(optional)</span>
                    </Label>
                    <div className="relative">
                      <Globe className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="slug"
                        name="slug"
                        value={slug}
                        onChange={(e) => setSlug(e.target.value)}
                        maxLength={50}
                        className={FIELD_CLASS}
                        placeholder={suggestedSlug}
                      />
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Lowercase letters, numbers and hyphens. Leave blank to auto-generate.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="email" className="text-[12.5px] font-medium text-muted-foreground">
                      Email
                    </Label>
                    <div className="relative">
                      <Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="email"
                        type="email"
                        name="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                        className={FIELD_CLASS}
                        placeholder="you@example.com"
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="password" className="text-[12.5px] font-medium text-muted-foreground">
                        Password
                      </Label>
                      <div className="relative">
                        <Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          id="password"
                          name="password"
                          type={showPassword ? "text" : "password"}
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          required
                          minLength={8}
                          className={`${FIELD_CLASS} pr-10`}
                          placeholder="8+ characters"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                          aria-label={showPassword ? "Hide password" : "Show password"}
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label
                        htmlFor="confirmPassword"
                        className="text-[12.5px] font-medium text-muted-foreground"
                      >
                        Confirm password
                      </Label>
                      <div className="relative">
                        <Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          id="confirmPassword"
                          name="confirmPassword"
                          type={showPassword ? "text" : "password"}
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          required
                          minLength={8}
                          className={FIELD_CLASS}
                          placeholder="Repeat password"
                        />
                      </div>
                    </div>
                  </div>

                  {TURNSTILE_CONFIGURED ? (
                    <div className="space-y-2">
                      <Label className="flex items-center gap-2 text-[12.5px] font-medium text-muted-foreground">
                        <ShieldCheck className="h-4 w-4 text-primary" />
                        Security verification
                      </Label>
                      <div ref={turnstileContainerRef} className="min-h-[65px]" />
                    </div>
                  ) : (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-[12px] leading-relaxed text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/[0.07] dark:text-amber-200/90">
                      Security verification is not configured for this deployment, so public
                      signups cannot be completed here yet. Please contact support to create your
                      workspace.
                    </div>
                  )}

                  <label className="flex cursor-pointer select-none items-start gap-2.5 text-[12px] leading-relaxed text-muted-foreground">
                    <input
                      id="acceptedTerms"
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => setAcceptedTerms(e.target.checked)}
                      required
                      className="mt-0.5 h-4 w-4 rounded border-input accent-primary"
                    />
                    <span>
                      I agree to the{" "}
                      <Link href="/terms" className="text-primary underline hover:opacity-80">
                        Terms of Service
                      </Link>{" "}
                      and{" "}
                      <Link href="/privacy" className="text-primary underline hover:opacity-80">
                        Privacy Policy
                      </Link>
                      , and understand my workspace includes a 48-hour free trial.
                    </span>
                  </label>

                  {error && (
                    <div
                      role="alert"
                      className="animate-fade rounded-xl border border-destructive/20 bg-destructive/[0.07] px-4 py-3 text-[13px] text-destructive"
                    >
                      {error}
                    </div>
                  )}

                  <Button
                    type="submit"
                    disabled={!ready || isLoading}
                    className="h-11 w-full rounded-xl bg-primary text-[14px] font-semibold text-primary-foreground shadow-sm transition-all duration-300 hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:ring-primary/30"
                  >
                    {isLoading ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Creating workspace...
                      </>
                    ) : (
                      "Create account"
                    )}
                  </Button>
                </form>
              </div>

              <p className="animate-fade mt-7 text-center text-[13px] text-muted-foreground [animation-delay:160ms]">
                Already have an account?{" "}
                <Link
                  href={`/login${callbackUrl !== "/dashboard" ? `?callbackUrl=${encodeURIComponent(callbackUrl)}` : ""}`}
                  className="font-medium text-primary transition-opacity hover:opacity-80"
                >
                  Sign in
                </Link>
              </p>
            </div>
          </main>

          <footer className="p-6 text-center text-[11.5px] text-muted-foreground">
            By creating an account you agree to our{" "}
            <Link href="/terms" className="underline transition-colors hover:text-foreground">
              Terms
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="underline transition-colors hover:text-foreground">
              Privacy Policy
            </Link>
            .
          </footer>
        </div>

        <aside className="relative hidden overflow-hidden lg:block">
          <Image
            src="/images/gym-floor.jpg"
            alt="Modern gym floor with weight racks and natural light"
            fill
            sizes="50vw"
            className="object-cover"
            priority
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-tr from-[#04120c]/95 via-[#04120c]/75 to-[#04120c]/30"
          />

          <div className="relative z-10 flex h-full items-center justify-center p-12">
            <div className="w-full max-w-md">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3 py-1.5 text-[11.5px] font-medium text-white/80 backdrop-blur">
              <Dumbbell className="h-3.5 w-3.5 text-emerald-300" />
              Your gym, your way
            </span>

            <h2 className="mt-6 text-balance text-[2.1rem] font-semibold leading-[1.1] tracking-[-0.025em] text-white">
              Everything you need on day one.
            </h2>
            <p className="mt-4 text-[14px] leading-relaxed text-white/45">
              {APP_NAME} provisions your workspace, booking slug and starter plans automatically —
              so you can open the doors instead of configuring software.
            </p>

            <ul className="mt-8 space-y-3.5">
              {[
                "48-hour free trial (1 location, 10 members), no card",
                "Default membership plans ready to use",
                "QR attendance and GST receipts",
                "Export or preserve your data anytime",
              ].map((feature) => (
                <li key={feature} className="flex items-center gap-3 text-[13.5px] text-white/65">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border border-emerald-400/25 bg-emerald-400/10">
                    <Check className="h-3.5 w-3.5 text-emerald-300" />
                  </span>
                  {feature}
                </li>
              ))}
            </ul>

            <div className="mt-10 rounded-2xl border border-white/15 bg-white/[0.08] p-5 backdrop-blur">
              <p className="text-[13px] italic leading-relaxed text-white/80">
                &ldquo;{APP_NAME} helped our gym launch online billing, QR check-ins and renewal
                tracking in minutes.&rdquo;
              </p>
            </div>

            <Link
              href="/features"
              className="group mt-6 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-emerald-300 transition-colors hover:text-emerald-200"
            >
              Explore all features
              <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5" />
            </Link>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background">
          <div className="flex items-center gap-3">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
            <span className="text-muted-foreground">Loading...</span>
          </div>
        </div>
      }
    >
      <SignupForm />
    </Suspense>
  );
}
