"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import {
  ArrowLeft,
  Check,
  Dumbbell,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { BrandMark } from "@/components/brand-mark";
import { AuthDivider, OAuthButtons } from "@/components/auth/OAuthButtons";
import { APP_NAME } from "@/lib/site-config";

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

function mapAuthErrorCode(code: string | null): string {
  switch (code) {
    case "OAuthEmailUnverified":
    case "UNVERIFIED_EMAIL":
      return "Your Google account email is not verified. Please verify your email with Google first.";
    case "OAuthEmailRequired":
      return "Your sign-in provider did not share an email address.";
    case "SIGNUP_DISABLED":
      return "New workspace signups are currently disabled. Existing owners and staff can sign in normally.";
    case "PROVIDER_DISABLED":
    case "OAuthProviderDisabled":
      return "GitHub signup and login are disabled. Please continue with Google or email and password.";
    case "ACCOUNT_DEACTIVATED":
    case "deactivated":
      return "This account has been deactivated. Contact your gym administrator.";
    case "AccessDenied":
      return "Sign-in could not be completed. Please try again or use your email and password.";
    default:
      return "";
  }
}

const FIELD_CLASS =
  "h-11 rounded-xl border-input bg-card pl-10 text-[14px] text-foreground placeholder:text-muted-foreground/70 focus-visible:border-primary/60 focus-visible:ring-primary/20";

function LoginForm() {
  const searchParams = useSearchParams();
  const callbackUrl = getSafeCallbackUrl(searchParams.get("callbackUrl"));
  const notice = searchParams.get("notice");
  const [contactNumber, setContactNumber] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(() =>
    mapAuthErrorCode(searchParams.get("error")) ||
    (notice === "workspace-created"
      ? "Your workspace was created. Click Continue with Google to open your dashboard."
      : ""),
  );
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => setReady(true), []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setIsLoading(true);

    try {
      const result = await signIn("credentials", {
        contactNumber,
        password,
        remember: rememberMe ? "true" : "false",
        redirect: false,
      });

      if (result?.error) {
        setError("Invalid contact number or password");
      } else if (result?.ok) {
        window.location.href = callbackUrl;
      } else {
        setError("Login failed. Please try again.");
      }
    } catch {
      setError("An error occurred. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-background text-foreground">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="animate-aurora absolute -left-32 -top-40 h-[32rem] w-[32rem] rounded-full bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.14),transparent_65%)] blur-3xl dark:bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.24),transparent_62%)]" />
      </div>

      <div className="relative z-10 grid min-h-screen lg:grid-cols-2">
        {/* Form column */}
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
            <div className="w-full max-w-[400px]">
              <div className="animate-rise text-center">
                <Link href="/" className="inline-flex items-center gap-2.5">
                  <BrandMark size={44} />
                </Link>
                <h1 className="mt-6 text-[1.75rem] font-semibold tracking-[-0.02em] text-foreground">
                  Welcome back
                </h1>
                <p className="mt-2 text-[14px] text-muted-foreground">
                  Sign in to your {APP_NAME} workspace
                </p>
              </div>

              <div className="animate-rise tile mt-8 p-6 shadow-[0_20px_60px_-40px_rgba(16,24,40,0.35)] [animation-delay:80ms] sm:p-7">
                <OAuthButtons callbackUrl={callbackUrl} disabled={isLoading} />
                <AuthDivider label="or sign in with email" />

                <form method="post" onSubmit={handleSubmit} className="space-y-5">
                  <div className="space-y-2">
                    <Label
                      htmlFor="contactNumber"
                      className="text-[12.5px] font-medium text-muted-foreground"
                    >
                      Email or phone
                    </Label>
                    <div className="relative">
                      <Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="contactNumber"
                        type="text"
                        name="contactNumber"
                        autoComplete="username"
                        value={contactNumber}
                        onChange={(e) => setContactNumber(e.target.value)}
                        required
                        aria-required
                        aria-invalid={error ? true : undefined}
                        className={FIELD_CLASS}
                        placeholder="you@example.com or phone"
                        aria-describedby={error ? "login-error" : undefined}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label
                        htmlFor="password"
                        className="text-[12.5px] font-medium text-muted-foreground"
                      >
                        Password
                      </Label>
                      <Link
                        href="/forgot-password"
                        className="rounded text-[12px] font-medium text-primary transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <div className="relative">
                      <Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="password"
                        name="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        aria-required
                        aria-invalid={error ? true : undefined}
                        className={`${FIELD_CLASS} pr-10`}
                        placeholder="Enter your password"
                        aria-describedby={error ? "login-error" : undefined}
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

                  <div className="flex items-center gap-2.5">
                    <Checkbox
                      id="remember"
                      checked={rememberMe}
                      onCheckedChange={(v) => setRememberMe(v === true)}
                      className="border-input data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground"
                      aria-describedby="remember-hint"
                    />
                    <div className="grid gap-0.5 leading-none">
                      <Label
                        htmlFor="remember"
                        className="cursor-pointer text-[12.5px] text-foreground"
                      >
                        Remember me for 30 days
                      </Label>
                      <p id="remember-hint" className="text-[11px] text-muted-foreground">
                        When off, your session expires sooner on this device.
                      </p>
                    </div>
                  </div>

                  {error && (
                    <div
                      id="login-error"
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
                        Signing in...
                      </>
                    ) : (
                      "Sign in"
                    )}
                  </Button>
                </form>
              </div>

              <p className="animate-fade mt-7 text-center text-[13px] text-muted-foreground [animation-delay:160ms]">
                Don&apos;t have an account?{" "}
                <Link
                  href={`/signup${callbackUrl !== "/dashboard" ? `?callbackUrl=${encodeURIComponent(callbackUrl)}` : ""}`}
                  className="font-medium text-primary transition-opacity hover:opacity-80"
                >
                  Start a free trial
                </Link>
              </p>
            </div>
          </main>

          <footer className="p-6 text-center text-[11.5px] leading-relaxed text-muted-foreground">
            <p>
              By signing in, you agree to our{" "}
              <Link href="/terms" className="underline transition-colors hover:text-foreground">
                Terms
              </Link>{" "}
              and{" "}
              <Link href="/privacy" className="underline transition-colors hover:text-foreground">
                Privacy Policy
              </Link>
              .
            </p>
            <p className="mt-1.5">
              © 2026 {APP_NAME}. Built on Fitness360 (Apache-2.0).
            </p>
          </footer>
        </div>

        {/* Brand column — photographic */}
        <aside className="relative hidden overflow-hidden lg:block">
          <Image
            src="/images/gym-training.jpg"
            alt="A trainer coaching a member on a cable machine"
            fill
            sizes="50vw"
            className="object-cover object-[center_35%]"
            priority
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-tr from-[#04120c]/95 via-[#04120c]/75 to-[#04120c]/30"
          />

          <div className="relative z-10 flex h-full items-center justify-center p-12">
            <div className="w-full max-w-md text-white/90">
              <span className="animate-fade inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3 py-1.5 text-[11.5px] font-medium text-white/80 backdrop-blur">
                <Dumbbell className="h-3.5 w-3.5 text-emerald-300" />
                One console for the whole gym
              </span>

              <h2 className="animate-rise mt-6 text-balance text-[2.1rem] font-semibold leading-[1.1] tracking-[-0.025em] text-white [animation-delay:80ms]">
                Manage your gym like a pro.
              </h2>
              <p className="animate-rise mt-4 text-[14px] leading-relaxed text-white/65 [animation-delay:140ms]">
                Memberships, renewals, QR attendance, GST receipts and analytics — together in one
                workspace that stays out of your way.
              </p>

              <ul className="animate-rise mt-8 space-y-3.5 [animation-delay:200ms]">
                {[
                  "Track members and payments effortlessly",
                  "QR-based attendance at the door",
                  "GST receipts and UPI billing built in",
                  "Multi-branch workspace with strict isolation",
                ].map((feature) => (
                  <li key={feature} className="flex items-center gap-3 text-[13.5px] text-white/80">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full border border-emerald-400/30 bg-emerald-400/15">
                      <Check className="h-3.5 w-3.5 text-emerald-300" />
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function LoginPage() {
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
      <LoginForm />
    </Suspense>
  );
}
