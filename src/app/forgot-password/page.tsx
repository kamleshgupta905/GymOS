"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, Phone } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function ForgotPasswordPage() {
  const [contactNumber, setContactNumber] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactNumber }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setSubmitted(true);
      } else {
        setError(data.error || "Failed to log recovery request");
      }
    } catch {
      setError("An error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <header className="relative z-10 p-6">
        <Link
          href="/login"
          className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 rounded-md"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          <span className="text-sm">Back to sign in</span>
        </Link>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 shadow-xl">
          <BrandMark size={56} className="mb-6" />
          <h1 className="text-2xl font-bold tracking-tight mb-2">Password recovery</h1>
          <p className="text-muted-foreground text-sm leading-relaxed mb-6">
            GymOS does not send recovery emails. Submit your phone or email to log a recovery request, then ask your Gym Owner or Administrator for a single-use recovery link.
          </p>

          {submitted ? (
            <div className="space-y-4">
              <p className="text-emerald-400 text-sm">
                If an active account matches, contact your Gym Owner or Administrator for your single-use recovery link.
              </p>
              <Button asChild className="w-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold rounded-xl">
                <Link href="/login">Return to sign in</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <Label htmlFor="contactNumber" className="text-foreground">Email or phone</Label>
                <div className="relative mt-1">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="contactNumber"
                    type="tel"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    placeholder="you@example.com or phone number"
                    className="pl-10 bg-background border-input text-foreground"
                    required
                    minLength={10}
                  />
                </div>
              </div>
              {error && <p className="text-red-400 text-sm">{error}</p>}
              <Button
                type="submit"
                disabled={loading}
                className="w-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold rounded-xl"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send reset link"}
              </Button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
