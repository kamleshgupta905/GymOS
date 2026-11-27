"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Dumbbell,
  Globe,
  Loader2,
  Mail,
  ShieldCheck,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { APP_NAME, MARKETING_SITE_URL, MARKETING_SITE_LABEL } from "@/lib/site-config";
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

type OnboardingPreview = {
  provider: string;
  email: string;
  name: string;
  turnstileRequired: boolean;
};

function OAuthOnboardingForm() {
  const [preview, setPreview] = useState<OnboardingPreview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [loadingPreview, setLoadingPreview] = useState(true);

  const [gymName, setGymName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [recoverableSignInUrl, setRecoverableSignInUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/oauth-onboarding", {
          credentials: "same-origin",
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !data.ok) {
          setPreviewError(
            data.error || "Missing or expired onboarding session. Please sign in with Google again.",
          );
        } else {
          setPreview({
            provider: data.provider,
            email: data.email,
            name: data.name,
            turnstileRequired: Boolean(data.turnstileRequired),
          });
        }
      } catch {
        if (!cancelled) {
          setPreviewError("Unable to verify onboarding session. Please try again.");
        }
      } finally {
        if (!cancelled) {
          setLoadingPreview(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const shouldRenderTurnstile =
    Boolean(preview?.turnstileRequired) && Boolean(TURNSTILE_SITE_KEY);

  useEffect(() => {
    if (!shouldRenderTurnstile || !turnstileContainerRef.current) return;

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
      turnstileWidgetIdRef.current = window.turnstile.render(
        turnstileContainerRef.current,
        {
          sitekey: TURNSTILE_SITE_KEY,
          action: "onboarding",
          theme: "dark",
          callback: (value) => setTurnstileToken(value),
          "expired-callback": () => setTurnstileToken(""),
          "error-callback": () => setTurnstileToken(""),
        },
      );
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
        script.src =
          "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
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
  }, [shouldRenderTurnstile]);

  const effectiveSlugPreview = slug.trim()
    ? slug.trim().toLowerCase()
    : gymName.trim()
      ? buildAutoGymSlugBase(gymName)
      : "your-gym";

  const handleGymNameChange = (value: string) => {
    setGymName(value);
    if (!slugEdited && value.trim().length >= 2) {
      setSlug(buildAutoGymSlugBase(value));
    }
  };

  const resetTurnstile = () => {
    setTurnstileToken("");
    if (turnstileWidgetIdRef.current && window.turnstile) {
      window.turnstile.reset(turnstileWidgetIdRef.current);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError("");
    setRecoverableSignInUrl(null);

    if (gymName.trim().length < 2) {
      setSubmitError("Gym name must be at least 2 characters.");
      return;
    }
    if (!acceptedTerms) {
      setSubmitError("Please accept the Terms of Service and Privacy Policy to continue.");
      return;
    }
    if (shouldRenderTurnstile && !turnstileToken) {
      setSubmitError("Please complete the security check before continuing.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/oauth-onboarding", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gymName: gymName.trim(),
          slug: slug.trim() || undefined,
          acceptedTerms,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(data.error || "Could not complete workspace setup.");
        if (data.code === "SESSION_ISSUE_FAILED" && data.redirectTo) {
          setRecoverableSignInUrl(String(data.redirectTo));
        } else {
          resetTurnstile();
        }
        return;
      }

      window.location.href = data.redirectTo || "/dashboard";
    } catch {
      setSubmitError("A network error occurred. Please try again.");
      resetTurnstile();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-black text-white flex flex-col">
      <div className="fixed inset-0 bg-gradient-to-br from-orange-500/10 via-transparent to-pink-500/10 pointer-events-none" />
      <header className="relative z-10 p-6">
        <a
          href={MARKETING_SITE_URL}
          className="inline-flex items-center gap-2 text-white/60 hover:text-white transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span className="text-sm">Back to {MARKETING_SITE_LABEL}</span>
        </a>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <div className="text-center mb-6">
            <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 via-red-500 to-pink-500 shadow-lg shadow-orange-500/30 mb-4">
              <Dumbbell className="h-8 w-8 text-white" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight mb-1">
              Set up your gym workspace
            </h1>
            <p className="text-sm text-white/55">
              Start your 48-hour {APP_NAME} Pro trial (up to 5 locations, unlimited members)
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-zinc-900/60 backdrop-blur-xl p-8">
            {loadingPreview ? (
              <div className="flex flex-col items-center justify-center py-8 gap-3 text-white/60">
                <Loader2 className="h-6 w-6 animate-spin" />
                <p className="text-sm">Verifying your Google account...</p>
              </div>
            ) : previewError ? (
              <div className="space-y-4 text-center">
                <div
                  role="alert"
                  className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm"
                >
                  {previewError}
                </div>
                <Button asChild className="w-full bg-orange-500 hover:bg-orange-600 text-white">
                  <Link href="/login">Return to Sign in</Link>
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="rounded-xl border border-white/10 bg-white/5 p-3 space-y-1.5 text-xs text-white/75">
                  <div className="flex items-center gap-2">
                    <User className="h-3.5 w-3.5 text-orange-400" />
                    <span className="font-medium text-white">{preview?.name}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Mail className="h-3.5 w-3.5 text-orange-400" />
                    <span>{preview?.email}</span>
                    <span className="ml-auto inline-flex items-center gap-1 text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" />
                      Verified
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="gymName" className="text-white/80">
                    Gym / Studio Name
                  </Label>
                  <div className="relative">
                    <Building2 className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
                    <Input
                      id="gymName"
                      value={gymName}
                      onChange={(e) => handleGymNameChange(e.target.value)}
                      placeholder="Iron Oak Fitness"
                      required
                      minLength={2}
                      maxLength={80}
                      className="pl-10 h-11 bg-white/5 border-white/10 text-white placeholder:text-white/30"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="slug" className="text-white/80">
                    Workspace URL Slug
                  </Label>
                  <div className="relative">
                    <Globe className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
                    <Input
                      id="slug"
                      value={slug}
                      onChange={(e) => {
                        setSlugEdited(true);
                        setSlug(e.target.value.toLowerCase());
                      }}
                      placeholder="iron-oak-fitness"
                      maxLength={50}
                      className="pl-10 h-11 bg-white/5 border-white/10 text-white font-mono text-sm placeholder:text-white/30"
                    />
                  </div>
                  <p className="text-xs text-white/45">
                    Workspace URL: <code className="text-orange-400">/g/{effectiveSlugPreview}</code>
                  </p>
                </div>

                {shouldRenderTurnstile ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs text-white/60">
                      <ShieldCheck className="h-3.5 w-3.5 text-orange-400" />
                      <span>Security verification</span>
                    </div>
                    <div ref={turnstileContainerRef} className="min-h-[65px]" />
                  </div>
                ) : null}

                <label className="flex items-start gap-2.5 text-xs text-white/75 cursor-pointer select-none">
                  <input
                    id="acceptedTerms"
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(e) => setAcceptedTerms(e.target.checked)}
                    required
                    className="mt-0.5 h-4 w-4 rounded border-white/20 bg-white/5 accent-orange-500"
                  />
                  <span>
                    I agree to the{" "}
                    <Link href="/terms" className="text-orange-400 underline hover:text-orange-300">
                      Terms of Service
                    </Link>{" "}
                    and{" "}
                    <Link href="/privacy" className="text-orange-400 underline hover:text-orange-300">
                      Privacy Policy
                    </Link>
                    .
                  </span>
                </label>

                {submitError ? (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm space-y-2"
                  >
                    <p>{submitError}</p>
                    {recoverableSignInUrl ? (
                      <Link
                        href={recoverableSignInUrl}
                        className="inline-block underline font-medium text-white hover:text-orange-300"
                      >
                        Go to Sign in
                      </Link>
                    ) : null}
                  </div>
                ) : null}

                <Button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-12 bg-gradient-to-r from-orange-500 to-pink-500 hover:from-orange-600 hover:to-pink-600 text-white font-semibold rounded-xl"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                      Creating workspace...
                    </>
                  ) : (
                    "Launch 48-hour Free Trial"
                  )}
                </Button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default function OAuthOnboardingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-black" />}>
      <OAuthOnboardingForm />
    </Suspense>
  );
}
