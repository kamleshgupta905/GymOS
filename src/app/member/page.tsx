"use client";
import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import QRCode from "qrcode";
import { MemberCheckIn } from "@/components/member/member-checkin";
import { MemberInbox } from "@/components/member/member-inbox";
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
    <div className="space-y-6 pb-24 pt-6 motion-safe:animate-[dashboard-enter_180ms_ease-out]">
      <header>
        <p className="text-sm text-muted-foreground">{profile.Gym.name}</p>
        <h1 className="text-3xl font-semibold">
          Hello, {profile.name.split(" ")[0]}
        </h1>
      </header>
      {error && <p role="alert">{error}</p>}
      {tab === "Membership" && (
        <>
          <section className="rounded-2xl bg-slate-900 p-6 text-white">
            <p className="text-sm uppercase tracking-widest">Your membership</p>
            <p className="mt-3 text-4xl font-semibold">
              {profile.remainingDays}{" "}
              <span className="text-base font-normal">days remaining</span>
            </p>
            <p className="mt-4">
              {profile.status} ·{" "}
              {profile.nextRenewalDate
                ? `Renews ${new Date(profile.nextRenewalDate).toLocaleDateString()}`
                : "No renewal date recorded"}
            </p>
            <p className="mt-2 text-sm text-slate-300">ID: {profile.id}</p>
          </section>
          <section className="rounded-2xl border p-5 text-center">
            <h2 className="font-semibold">Attendance QR</h2>
            {qr && (
              <Image
                src={qr}
                  unoptimized
                alt="Your personal attendance QR"
                width={256}
                height={256}
                className="mx-auto mt-3"
              />
            )}
            <p className="text-sm text-muted-foreground">
              Show this to your gym scanner. Refreshes every minute.
            </p>
          </section>
          <Link
            className="block rounded-xl border p-4 font-medium"
            href="/member/classes"
          >
            Browse and book classes
          </Link>
        </>
      )}
      {(tab === "Membership" || tab === "Attendance") && <MemberCheckIn onRecorded={refresh} />}
      {tab === "Attendance" && (
        <section>
          <h2 className="mb-4 text-xl font-semibold">Recent attendance</h2>
          {profile.Attendance.length ? (
            profile.Attendance.map((a) => (
              <p key={a.id} className="border-b py-3">
                {new Date(a.checkIn).toLocaleString()} ·{" "}
                {a.checkOut ? "Completed" : "Checked in"}
              </p>
            ))
          ) : (
            <p>No attendance recorded yet.</p>
          )}
        </section>
      )}
      {tab === "Training" && (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">Your training</h2>
          {!profile.Workout.length && (
            <p>No workout assigned. Ask your trainer.</p>
          )}
          {profile.Workout.map((w) => (
            <article key={w.id} className="rounded-xl border p-4">
              <h3 className="font-semibold">{w.name}</h3>
              <p>{w.description}</p>
            </article>
          ))}
          <h2 className="text-xl font-semibold">Diet plans</h2>
          {!profile.DietPlanAssignment.length && <p>No diet plan assigned.</p>}
          {profile.DietPlanAssignment.map((d) => (
            <article key={d.id} className="rounded-xl border p-4">
              <h3>{d.title}</h3>
              <p className="whitespace-pre-wrap">{d.notes}</p>
            </article>
          ))}
        </section>
      )}
      {tab === "Payments" && (
        <section>
          <h2 className="text-xl font-semibold">Payment history</h2>
          <p className="mt-3">Pending dues: ₹{profile.pendingDues}</p>
          {!profile.Payment.length && <p>No payments recorded.</p>}
          {profile.Payment.map((p) => (
            <article key={p.id} className="flex justify-between border-b py-4">
              <div>
                <p>{new Date(p.receivedAt).toLocaleDateString()}</p>
                <p className="text-sm text-muted-foreground">
                  {p.method} · {p.status}
                </p>
              </div>
              <div className="text-right">
                <strong>₹{p.amount}</strong>
                <a
                  className="mt-2 block text-sm underline"
                  href={`/api/member/receipts/${encodeURIComponent(p.id)}`}
                >
                  Download receipt
                </a>
              </div>
            </article>
          ))}
        </section>
      )}
      {tab === "Inbox" && <MemberInbox />}
      <Button
        variant="outline"
        onClick={async () => {
          await fetch("/api/member/session", { method: "DELETE" });
          setProfile(null);
          setQr("");
        }}
      >
        Sign out on all devices
      </Button>
      <nav
        aria-label="Member navigation"
        className="fixed inset-x-0 bottom-0 z-10 mx-auto flex max-w-lg justify-around border-t bg-background p-3"
      >
        {["Membership", "Attendance", "Training", "Payments", "Inbox"].map(
          (label) => (
            <button
              key={label}
              onClick={() => setTab(label)}
              aria-current={label === tab ? "page" : undefined}
              className={`min-h-11 px-2 text-sm ${label === tab ? "font-bold text-primary" : "text-muted-foreground"}`}
            >
              {label}
            </button>
          ),
        )}
      </nav>
    </div>
  );
}
