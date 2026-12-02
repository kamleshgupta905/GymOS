"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
type ClassRow = {
  id: string;
  name: string;
  startsAt: string;
  capacity: number;
  bookingsCount: number;
  booked: boolean;
};
export default function MemberClassesPage() {
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  async function load() {
    try {
      const response = await fetch("/api/member/classes", {
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load classes");
      setClasses(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection failed");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function book(c: ClassRow) {
    setBusy(c.id);
    setError("");
    try {
      const response = await fetch("/api/member/classes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classId: c.id, cancel: c.booked }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Booking failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Booking failed");
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="space-y-4 pt-6">
      <Link href="/member" className="text-sm underline">
        Your membership
      </Link>
      <h1 className="text-2xl font-semibold">Upcoming classes</h1>
      {error && <p role="alert">{error}</p>}
      {loading ? (
        <p role="status">Loading…</p>
      ) : !classes.length ? (
        <p>No upcoming classes. Ask your gym for the next schedule.</p>
      ) : (
        classes.map((c) => (
          <article key={c.id} className="space-y-3 rounded-xl border p-4">
            <h2 className="font-semibold">{c.name}</h2>
            <p>{new Date(c.startsAt).toLocaleString()}</p>
            <p>
              {c.bookingsCount} / {c.capacity} spots
            </p>
            <Button
              onClick={() => void book(c)}
              disabled={!!busy || (!c.booked && c.bookingsCount >= c.capacity)}
            >
              {busy === c.id
                ? "Saving…"
                : c.booked
                  ? "Cancel booking"
                  : "Book class"}
            </Button>
          </article>
        ))
      )}
    </div>
  );
}
