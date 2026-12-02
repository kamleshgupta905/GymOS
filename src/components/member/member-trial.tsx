"use client";

import { useState } from "react";
import Image from "next/image";
import { QrScanner } from "@/components/member/qr-scanner";
import { Button } from "@/components/ui/button";
import {
  CalendarDays,
  Check,
  Dumbbell,
  Home,
  Receipt,
  Bell,
} from "lucide-react";

const tabs = [
  { name: "Home", icon: Home },
  { name: "Classes", icon: CalendarDays },
  { name: "Training", icon: Dumbbell },
  { name: "Payments", icon: Receipt },
  { name: "Inbox", icon: Bell },
] as const;
type Tab = (typeof tabs)[number]["name"];
const classes = [
  {
    name: "Strength fundamentals",
    time: "Tomorrow · 7:00–8:00 AM",
    trainer: "Coach Asha",
    spots: 6,
  },
  {
    name: "Yoga & mobility",
    time: "Tomorrow · 6:00–7:00 PM",
    trainer: "Coach Ravi",
    spots: 4,
  },
];

export function MemberTrial() {
  const [started, setStarted] = useState(false);
  const [tab, setTab] = useState<Tab>("Home");
  const [bookings, setBookings] = useState<string[]>([]);
  const [read, setRead] = useState(false);
  const [notice, setNotice] = useState("");
  const [checkedIn, setCheckedIn] = useState(false);
  const [gymQr, setGymQr] = useState("");
  const sampleCode = "gymos:trial:attendance:v1";
  const recordScan = (value: string) => {
    if (value !== sampleCode) {
      setNotice(
        "This QR is not the sample gym QR. Use Show sample gym QR below.",
      );
      return;
    }
    if (checkedIn) {
      setNotice("Sample attendance is already recorded for today.");
      return;
    }
    setCheckedIn(true);
    setNotice(
      "Sample attendance recorded. No real attendance record was created.",
    );
  };
  const reset = () => {
    setStarted(false);
    setTab("Home");
    setBookings([]);
    setRead(false);
    setNotice("");
    setCheckedIn(false);
    setGymQr("");
  };
  return (
    <div className="space-y-6 pb-24 pt-5">
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm">
        <p className="font-semibold text-emerald-700 dark:text-emerald-300">
          Interactive trial · Sample data
        </p>
        <p className="mt-1 text-muted-foreground">
          Explore without a gym ID or password. Changes last until you refresh.
          No real payments, messages or member records.
        </p>
      </div>
      {!started ? (
        <section className="space-y-5 rounded-2xl border bg-card p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">
            Welcome to GymOS
          </p>
          <h1 className="text-3xl font-bold tracking-tight">
            Try the member app.
          </h1>
          <p className="text-muted-foreground">
            View a sample membership, try booking a class, and explore training,
            payments and notifications.
          </p>
          <Button className="w-full" onClick={() => setStarted(true)}>
            Start trial
          </Button>
          <p className="text-xs text-muted-foreground">
            This guided demo uses sample screens. It does not test live account
            activation or provider delivery.
          </p>
        </section>
      ) : (
        <>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm text-muted-foreground">
                GymOS Demo Fitness
              </p>
              <h1 className="text-2xl font-bold">Hello, Trial Member</h1>
            </div>
            <Button variant="outline" size="sm" onClick={reset}>
              Reset trial
            </Button>
          </div>
          {tab === "Home" && (
            <div className="space-y-5">
              <section className="space-y-3 rounded-xl border bg-card p-4">
                <h2 className="font-semibold">Attendance</h2>
                <p className="text-sm text-muted-foreground">
                  At the gym, scan the gym’s QR to check in.
                </p>
                {checkedIn && (
                  <p className="font-medium text-emerald-700">
                    Checked in today · Sample attendance
                  </p>
                )}
                <QrScanner onScan={recordScan} />
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={async () => {
                    const { toDataURL } = await import("qrcode");
                    setGymQr(
                      await toDataURL(sampleCode, { width: 240, margin: 2 }),
                    );
                  }}
                >
                  Show sample gym QR
                </Button>
                {gymQr && (
                  <div className="space-y-2 text-center">
                    <Image
                      src={gymQr}
                      width={240}
                      height={240}
                      alt="Sample gym check-in QR"
                      className="mx-auto"
                      unoptimized
                    />
                    <a
                      href={gymQr}
                      download="gymos-sample-gym-qr.png"
                      className="text-sm underline"
                    >
                      Download sample QR image
                    </a>
                    <p className="text-xs text-muted-foreground">
                      Scan this QR from another screen, or download and select
                      the image above.
                    </p>
                  </div>
                )}
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => recordScan(sampleCode)}
                >
                  Try sample check-in without camera
                </Button>
              </section>

              <section className="rounded-2xl bg-primary p-6 text-primary-foreground shadow-sm">
                <p className="text-sm opacity-80">Your sample membership</p>
                <div className="mt-2 flex items-center justify-between">
                  <h2 className="text-2xl font-bold">Monthly Unlimited</h2>
                  <span className="rounded-full bg-white/20 px-3 py-1 text-xs">
                    Active
                  </span>
                </div>
                <p className="mt-5 text-4xl font-bold">
                  24{" "}
                  <span className="text-base font-normal opacity-80">
                    days remaining
                  </span>
                </p>
              </section>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border bg-card p-4">
                  <p className="text-sm text-muted-foreground">
                    Visits this month
                  </p>
                  <p className="mt-2 text-3xl font-bold">
                    {12 + (checkedIn ? 1 : 0)}
                  </p>
                </div>
                <div className="rounded-xl border bg-card p-4">
                  <p className="text-sm text-muted-foreground">
                    Classes booked
                  </p>
                  <p className="mt-2 text-3xl font-bold">{bookings.length}</p>
                </div>
              </div>
              <section className="rounded-xl border bg-card p-5">
                <h2 className="font-semibold">Your recent attendance</h2>
                <div className="mt-4 space-y-3">
                  {[
                    ...(checkedIn ? ["Today · Sample QR check-in"] : []),
                    "Yesterday · 7:05 AM",
                    "Monday · 7:18 AM",
                  ].map((day) => (
                    <div key={day} className="flex justify-between text-sm">
                      <span>{day}</span>
                      <span className="flex items-center gap-1 text-emerald-600">
                        <Check className="h-4 w-4" /> Checked in
                      </span>
                    </div>
                  ))}
                </div>
              </section>
              <Button
                className="w-full"
                variant="outline"
                onClick={() => setTab("Classes")}
              >
                Browse sample classes
              </Button>
            </div>
          )}
          {tab === "Classes" && (
            <section className="space-y-4">
              <h2 className="text-xl font-semibold">Find your next class</h2>
              {classes.map((item) => {
                const booked = bookings.includes(item.name);
                return (
                  <article
                    key={item.name}
                    className="space-y-3 rounded-xl border bg-card p-5"
                  >
                    <div className="flex justify-between gap-3">
                      <h3 className="font-semibold">{item.name}</h3>
                      <span className="text-xs text-muted-foreground">
                        {item.spots - (booked ? 1 : 0)} spots
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {item.time}
                      <br />
                      {item.trainer}
                    </p>
                    <Button
                      variant={booked ? "outline" : "default"}
                      className="w-full"
                      onClick={() => {
                        setBookings((items) =>
                          booked
                            ? items.filter((name) => name !== item.name)
                            : [...items, item.name],
                        );
                        setNotice(
                          booked
                            ? "Sample booking cancelled."
                            : "Sample class booked. No real reservation was made.",
                        );
                      }}
                    >
                      {booked ? "Cancel sample booking" : "Book sample class"}
                    </Button>
                  </article>
                );
              })}
            </section>
          )}
          {tab === "Training" && (
            <section className="space-y-4">
              <h2 className="text-xl font-semibold">
                Your sample training plan
              </h2>
              <article className="rounded-xl border bg-card p-5">
                <h3 className="font-semibold">Day 1 · Full-body strength</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Warm up for 5 minutes. Follow your own coach’s advice.
                </p>
                <div className="mt-4 divide-y">
                  {[
                    "Bodyweight squat — 3 × 12",
                    "Incline push-up — 3 × 10",
                    "Dumbbell row — 3 × 12",
                    "Plank — 3 × 30 seconds",
                  ].map((exercise) => (
                    <p className="py-3 text-sm" key={exercise}>
                      {exercise}
                    </p>
                  ))}
                </div>
              </article>
              <article className="rounded-xl border bg-card p-5">
                <h3 className="font-semibold">Sample nutrition notes</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  Balanced meals, regular hydration, and consistent sleep.
                  Example content only; your personalised plan comes from your
                  coach.
                </p>
              </article>
            </section>
          )}
          {tab === "Payments" && (
            <section className="space-y-4">
              <h2 className="text-xl font-semibold">Sample payment history</h2>
              <article className="rounded-xl border bg-card p-5">
                <p className="text-sm text-muted-foreground">
                  Sample outstanding balance
                </p>
                <p className="mt-2 text-3xl font-bold">₹0</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  No checkout is connected in this demo.
                </p>
              </article>
              <article className="rounded-xl border bg-card p-5">
                <div className="flex justify-between">
                  <h3 className="font-semibold">Monthly membership</h3>
                  <span className="text-emerald-600">₹1,500</span>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  Example receipt · DEMO-001 · Paid by UPI
                </p>
                <p className="mt-3 text-xs text-muted-foreground">
                  Sample record only. No money was collected.
                </p>
              </article>
            </section>
          )}
          {tab === "Inbox" && (
            <section className="space-y-4">
              <h2 className="text-xl font-semibold">Your sample inbox</h2>
              <article className="space-y-3 rounded-xl border bg-card p-5">
                <h3 className="font-semibold">Welcome to GymOS</h3>
                <p className="text-sm text-muted-foreground">
                  Your membership, training and class bookings are all in one
                  place.
                </p>
                {read ? (
                  <p className="text-sm text-muted-foreground">Read</p>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setRead(true)}
                  >
                    Mark sample notification read
                  </Button>
                )}
              </article>
            </section>
          )}
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
          <nav
            aria-label="Trial navigation"
            className="sticky bottom-3 grid grid-cols-5 gap-1 rounded-2xl border bg-card p-2 shadow-lg"
          >
            {tabs.map(({ name, icon: Icon }) => (
              <button
                key={name}
                type="button"
                aria-current={tab === name ? "page" : undefined}
                onClick={() => {
                  setTab(name);
                  setNotice("");
                }}
                className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-1 text-xs ${tab === name ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-muted"}`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                {name}
              </button>
            ))}
          </nav>
        </>
      )}
    </div>
  );
}
