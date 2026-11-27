"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Suspense, useState } from "react";
import { Eye, EyeOff, Loader2, Lock, Mail, Dumbbell, ArrowLeft, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthDivider, OAuthButtons } from "@/components/auth/OAuthButtons";
import { APP_NAME, MARKETING_SITE_URL, MARKETING_SITE_LABEL } from "@/lib/site-config";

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
    case "ACCOUNT_DEACTIVATED":
    case "deactivated":
      return "This account has been deactivated. Contact your gym administrator.";
    case "AccessDenied":
      return "Sign-in could not be completed. Please try again or use your email and password.";
    default:
      return "";
  }
}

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
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      {/* Left Side - Form */}
      <div className="flex-1 flex flex-col">
        {/* Header */}
        <header className="relative z-10 p-6">
          <a
            href={MARKETING_SITE_URL}
            className="inline-flex items-center gap-2 text-slate-400 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 rounded-md"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="text-sm">Back to {MARKETING_SITE_LABEL}</span>
          </a>
        </header>

        {/* Main Content */}
        <main className="relative z-10 flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md">
            {/* Logo & Title */}
            <div className="text-center mb-8">
              <a href={MARKETING_SITE_URL} className="inline-flex items-center justify-center gap-3 mb-6">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500 text-slate-950 shadow-sm">
                  <Dumbbell className="h-8 w-8" />
                </div>
              </a>
              <h1 className="text-2xl font-bold tracking-tight mb-2 text-white">Welcome back</h1>
              <p className="text-slate-400">Sign in to your {APP_NAME} workspace</p>
            </div>

            {/* Login Card */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-8 shadow-xl">
              <OAuthButtons callbackUrl={callbackUrl} disabled={isLoading} />
              <AuthDivider label="or sign in with email" />

              <form onSubmit={handleSubmit} className="space-y-5">
                {/* Email or phone */}
                <div className="space-y-2">
                  <Label htmlFor="contactNumber" className="text-sm text-white/70">
                    Email or phone
                  </Label>
                  <div className="relative">
                    <Mail className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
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
                      className="h-12 pl-11 bg-white/5 border-white/10 text-white placeholder:text-white/30 focus-visible:border-orange-500/50 focus-visible:ring-orange-500/30 rounded-xl"
                      placeholder="you@example.com or phone number"
                      aria-describedby={error ? "login-error" : undefined}
                    />
                  </div>
                </div>

                {/* Password Field */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password" className="text-sm text-white/70">
                      Password
                    </Label>
                    <Link 
                      href="/forgot-password" 
                      className="text-xs text-orange-400 hover:text-orange-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50 rounded"
                    >
                      Forgot password?
                    </Link>
                  </div>
                  <div className="relative">
                    <Lock className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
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
                      className="h-12 pl-11 pr-11 bg-white/5 border-white/10 text-white placeholder:text-white/30 focus-visible:border-orange-500/50 focus-visible:ring-orange-500/30 rounded-xl"
                      placeholder="Enter your password"
                      aria-describedby={error ? "login-error" : undefined}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70 transition-colors rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Remember Me */}
                <div className="flex items-center gap-3">
                  <Checkbox
                    id="remember"
                    checked={rememberMe}
                    onCheckedChange={(v) => setRememberMe(v === true)}
                    className="border-white/30 bg-white/5 data-[state=checked]:bg-orange-500 data-[state=checked]:border-orange-500 data-[state=checked]:text-white"
                    aria-describedby="remember-hint"
                  />
                  <div className="grid gap-0.5 leading-none">
                    <Label htmlFor="remember" className="text-sm text-white/60 cursor-pointer">
                      Remember me for 30 days
                    </Label>
                    <p id="remember-hint" className="text-xs text-white/35">
                      When off, your session expires sooner on this device.
                    </p>
                  </div>
                </div>

                {/* Error Message */}
                {error && (
                  <div 
                    id="login-error"
                    role="alert"
                    className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm"
                  >
                    {error}
                  </div>
                )}

                {/* Submit Button */}
                <Button
                  type="submit"
                  disabled={isLoading}
                  className="w-full h-11 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:ring-emerald-500/40"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                      Signing in...
                    </>
                  ) : (
                    "Sign in"
                  )}
                </Button>
              </form>
            </div>

            {/* Sign Up Link */}
            <p className="text-center mt-8 text-sm text-slate-400">
              Don&apos;t have an account?{" "}
              <Link href="/signup" className="text-emerald-400 hover:text-emerald-300 font-medium transition-colors">
                Sign up free
              </Link>
            </p>
          </div>
        </main>

        {/* Footer */}
        <footer className="relative z-10 p-6 text-center space-y-2">
          <p className="text-xs text-white/40">
            By signing in, you agree to our{" "}
            <Link href="/terms" className="underline hover:text-white/70">
              Terms
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="underline hover:text-white/70">
              Privacy Policy
            </Link>
            .
          </p>
          <p className="text-xs text-white/30">
            © 2026 {APP_NAME}. Built on Fitness360 (Apache-2.0).
          </p>
        </footer>
      </div>

      {/* Right Side - Branding (Desktop Only) */}
      <div className="hidden lg:flex lg:w-1/2 relative overflow-hidden border-l border-slate-800 bg-slate-900">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(148,163,184,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.06)_1px,transparent_1px)] bg-[size:40px_40px]" />
        
        <div className="relative z-10 flex flex-col items-center justify-center p-12 text-center">
          <div className="max-w-md">
            <h2 className="text-3xl font-bold text-white mb-4">
              Manage Your Gym Like a Pro
            </h2>
            <p className="text-white/80 mb-8">
              Run memberships, renewals, QR attendance, receipts, and analytics from one unified {APP_NAME} workspace.
            </p>
            
            {/* Features List */}
            <div className="space-y-4 text-left">
              {[
                "Track members & payments effortlessly",
                "In-app alerts & Android push notifications",
                "QR-based attendance system",
                "Multi-tenant gym workspace & analytics",
              ].map((feature, index) => (
                <div key={index} className="flex items-center gap-3">
                  <div className="w-6 h-6 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  </div>
                  <span className="text-slate-200">{feature}</span>
                </div>
              ))}
            </div>

            {/* Testimonial */}
            <div className="mt-12 p-6 rounded-2xl bg-slate-950/70 border border-slate-800 text-left">
              <p className="text-slate-200 italic mb-4">
                &ldquo;{APP_NAME} streamlined our renewals, QR check-ins, and monthly collections across the entire team.&rdquo;
              </p>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-bold">
                  R
                </div>
                <div>
                  <div className="font-medium text-white">Rajesh Sharma</div>
                  <div className="text-sm text-slate-400">FitZone Gym, Mumbai</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="flex items-center gap-3">
          <Loader2 className="h-6 w-6 animate-spin text-orange-400" />
          <span className="text-white/60">Loading...</span>
        </div>
      </div>
    }>
      <LoginForm />
    </Suspense>
  );
}
