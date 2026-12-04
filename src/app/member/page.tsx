"use client";
import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import QRCode from "qrcode";
import {
  BadgeCheck,
  CalendarCheck2,
  CreditCard,
  Dumbbell,
  Inbox,
  LogOut,
  QrCode,
  Sparkles,
} from "lucide-react";
import { MemberCheckIn } from "@/components/member/member-checkin";
import { MemberInbox } from "@/components/member/member-inbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
type Profile = {
  id: string;
  name: string;
  status: string;
  nextRenewalDate: string | null;
  remainingDays: number;
  pendingDues: string;
  qrData: string;
  Gym: { name: string };
  Payment: {
    id: string;
    amount: string;
    receivedAt: string;
    method: string;
    status: string;
  }[];
  Attendance: { id: string; checkIn: string; checkOut: string | null }[];
  Workout: { id: string; name: string; description: string | null }[];
  DietPlanAssignment: { id: string; title: string; notes: string | null }[];
};
export default function MemberHomePage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activation, setActivation] = useState("");
  const [qr, setQr] = useState("");
  const [tab, setTab] = useState("Membership");
  async function refresh() {
    try {
      const response = await fetch("/api/member/profile", {
        cache: "no-store",
      });
      if (response.status === 401) {
        setProfile(null);
        return;
      }
      if (!response.ok)
        throw new Error("Could not load your account. Please retry.");
      const data = (await response.json()) as Profile;
      setProfile(data);
      setError("");
      setQr(await QRCode.toDataURL(data.qrData, { width: 256, margin: 4 }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection failed");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    const value = new URLSearchParams(location.hash.slice(1)).get("activate");
    if (value) {
      setActivation(value);
      history.replaceState(null, "", "/member");
    }
    void refresh();
    const interval = setInterval(() => void refresh(), 60000);
    return () => clearInterval(interval);
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch(
        activation ? "/api/member/activate" : "/api/member/session",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            activation
              ? { token: activation, password: form.get("password") }
              : {
                  gymId: form.get("gymId"),
                  phone: form.get("phone"),
                  password: form.get("password"),
                },
          ),
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "Please check your details",
        );
      if (activation) {
        setActivation("");
        setError(
          "Password saved. Sign in with your gym ID and registered phone.",
        );
      } else await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }
  if (loading)
    return (
      <p className="py-8" role="status">
        Loading your membership…
      </p>
    );
  if (!profile || activation)
    return (
      <div className="mt-8 space-y-5">
        <div>
          <p className="text-sm font-semibold uppercase tracking-widest text-primary">
            GymOS Member
          </p>
          <h1 className="mt-2 text-3xl font-semibold">
            {activation ? "Set your password" : "Your gym, in your pocket."}
          </h1>
          <p className="mt-3 text-muted-foreground">
            {activation
              ? "Choose at least 12 characters. This link can be used once."
              : "Sign in to view your membership, attendance and training. Ask the front desk for your gym ID and activation link."}
          </p>
        </div>
        <form method="post" className="space-y-4" onSubmit={submit}>
          {!activation && (
            <>
              <label className="block space-y-2">
                <span>Gym ID</span>
                <Input name="gymId" required autoComplete="organization" />
              </label>
              <label className="block space-y-2">
                <span>Registered phone</span>
                <Input
                  name="phone"
                  required
                  type="tel"
                  autoComplete="username"
                />
              </label>
            </>
          )}
          <label className="block space-y-2">
            <span>Password</span>
            <Input
              name="password"
              type="password"
              required
              minLength={activation ? 12 : 1}
              maxLength={128}
              autoComplete={activation ? "new-password" : "current-password"}
            />
          </label>
          <Button className="w-full" disabled={busy}>
            {busy
              ? "Please wait…"
              : activation
                ? "Activate account"
                : "Sign in"}
          </Button>
        </form>
        <p className="text-sm text-muted-foreground">
          Forgot your password? The front desk can verify your identity and
          issue a private reset link.
        </p>
        {error && <p role="alert">{error}</p>}
      </div>
    );
  return (
    <div className="space-y-5 pb-24 pt-6">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold uppercase tracking-wider text-primary">
            {profile.Gym.name}
          </p>
          <h1 className="truncate text-2xl font-bold tracking-tight">
            Hi, {profile.name.split(" ")[0]}
          </h1>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 gap-1.5"
          onClick={async () => {
            await fetch("/api/member/session", { method: "DELETE" });
            setProfile(null);
            setQr("");
          }}
        >
          <LogOut className="size-3.5" />
          Sign out
        </Button>
      </header>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
          {error}
        </p>
      )}

      <div key={tab} className="space-y-5 motion-safe:animate-[dashboard-enter_160ms_ease-out]">
        {tab === "Membership" && (
          <>
            <section className="rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-50 via-card to-card p-5 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  <Sparkles className="size-3.5" />
                  Your Membership
                </p>
                <Badge
                  variant="outline"
                  className={
                    profile.status === "ACTIVE"
                      ? "border-emerald-300 bg-emerald-500/10 text-emerald-700"
                      : "border-amber-300 bg-amber-500/10 text-amber-800"
                  }
                >
                  {profile.status}
                </Badge>
              </div>
              <p className="mt-3 text-4xl font-bold tracking-tight tabular-nums text-foreground">
                {profile.remainingDays}{" "}
                <span className="text-sm font-medium text-muted-foreground">days left</span>
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {profile.nextRenewalDate
                  ? `Renews on ${new Date(profile.nextRenewalDate).toLocaleDateString()}`
                  : "Ask the front desk to set your renewal date"}
                {" · "}
                <span className="font-mono">ID: {profile.id}</span>
              </p>
            </section>

            <section className="rounded-2xl border bg-card p-5 text-center shadow-xs">
              <h2 className="flex items-center justify-center gap-1.5 text-sm font-semibold">
                <QrCode className="size-4 text-primary" />
                Attendance QR Pass
              </h2>
              {qr && (
                <Image
                  src={qr}
                  unoptimized
                  alt="Your personal attendance QR"
                  width={220}
                  height={220}
                  className="mx-auto mt-3 rounded-xl border bg-white p-2"
                />
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                Show this QR at reception. Refreshes automatically every minute.
              </p>
            </section>

            <Link
              className="flex items-center justify-between rounded-2xl border bg-card p-4 text-sm font-semibold shadow-xs transition-all hover:border-primary/40 hover:-translate-y-0.5"
              href="/member/classes"
            >
              <span>Browse and book gym classes</span>
              <span className="text-xs font-medium text-primary">Open →</span>
            </Link>
          </>
        )}

        {(tab === "Membership" || tab === "Attendance") && (
          <MemberCheckIn onRecorded={refresh} />
        )}

        {tab === "Attendance" && (
          <section className="rounded-2xl border bg-card p-5 shadow-xs">
            <h2 className="mb-3 text-base font-semibold">Recent Attendance</h2>
            {profile.Attendance.length ? (
              <div className="divide-y">
                {profile.Attendance.map((a) => (
                  <div key={a.id} className="flex items-center justify-between py-2.5 text-xs">
                    <span className="font-medium text-foreground">
                      {new Date(a.checkIn).toLocaleString()}
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {a.checkOut ? "Completed" : "Checked in"}
                    </Badge>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No attendance recorded yet.</p>
            )}
          </section>
        )}

        {tab === "Training" && (
          <section className="space-y-3">
            <h2 className="text-base font-semibold">Workouts</h2>
            {!profile.Workout.length && (
              <p className="rounded-2xl border bg-card p-4 text-xs text-muted-foreground">
                No workout assigned yet. Ask your trainer.
              </p>
            )}
            {profile.Workout.map((w) => (
              <article key={w.id} className="rounded-2xl border bg-card p-4 shadow-xs">
                <h3 className="text-sm font-semibold">{w.name}</h3>
                {w.description && (
                  <p className="mt-1 text-xs text-muted-foreground">{w.description}</p>
                )}
              </article>
            ))}
            <h2 className="pt-2 text-base font-semibold">Diet Plans</h2>
            {!profile.DietPlanAssignment.length && (
              <p className="rounded-2xl border bg-card p-4 text-xs text-muted-foreground">
                No diet plan assigned yet.
              </p>
            )}
            {profile.DietPlanAssignment.map((d) => (
              <article key={d.id} className="rounded-2xl border bg-card p-4 shadow-xs">
                <h3 className="text-sm font-semibold">{d.title}</h3>
                {d.notes && (
                  <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">
                    {d.notes}
                  </p>
                )}
              </article>
            ))}
          </section>
        )}

        {tab === "Payments" && (
          <section className="space-y-3">
            <div className="flex items-center justify-between rounded-2xl border bg-card p-4 shadow-xs">
              <span className="text-xs font-medium text-muted-foreground">Pending Dues</span>
              <strong className="text-lg font-bold tabular-nums">₹{profile.pendingDues}</strong>
            </div>
            <div className="rounded-2xl border bg-card p-4 shadow-xs">
              <h2 className="mb-2 text-base font-semibold">Payment History</h2>
              {!profile.Payment.length && (
                <p className="text-xs text-muted-foreground">No payments recorded.</p>
              )}
              <div className="divide-y">
                {profile.Payment.map((p) => (
                  <article key={p.id} className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-sm font-medium">
                        {new Date(p.receivedAt).toLocaleDateString()}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {p.method} · {p.status}
                      </p>
                    </div>
                    <div className="text-right">
                      <strong className="text-sm tabular-nums">₹{p.amount}</strong>
                      <a
                        className="mt-1 block text-xs font-medium text-primary hover:underline"
                        href={`/api/member/receipts/${encodeURIComponent(p.id)}`}
                      >
                        Receipt PDF
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </section>
        )}

        {tab === "Inbox" && <MemberInbox />}
      </div>

      <nav
        aria-label="Member navigation"
        className="fixed inset-x-0 bottom-0 z-20 mx-auto grid max-w-lg grid-cols-5 border-t bg-background/95 px-1 py-1.5 backdrop-blur-md"
      >
        {(
          [
            { id: "Membership", label: "Pass", icon: BadgeCheck },
            { id: "Attendance", label: "Check-in", icon: CalendarCheck2 },
            { id: "Training", label: "Plan", icon: Dumbbell },
            { id: "Payments", label: "Dues", icon: CreditCard },
            { id: "Inbox", label: "Inbox", icon: Inbox },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = item.id === tab;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-medium transition-colors ${
                active
                  ? "bg-primary/10 font-semibold text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="size-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
