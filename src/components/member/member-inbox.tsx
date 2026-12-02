"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
type Notice = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
};
export function MemberInbox() {
  const [items, setItems] = useState<Notice[]>([]);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  async function load() {
    try {
      const r = await fetch("/api/member/notifications", { cache: "no-store" });
      if (!r.ok) throw new Error("Unable to load inbox");
      const data = await r.json();
      setItems(data.notifications);
      setPublicKey(data.publicKey);
    } catch {
      setMessage("Could not load notifications. Please retry.");
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function subscribe() {
    try {
      if (
        !publicKey ||
        !("serviceWorker" in navigator) ||
        !("PushManager" in window) ||
        !("Notification" in window)
      ) {
        setMessage("Push is unavailable. Your inbox remains available.");
        return;
      }
      if ((await Notification.requestPermission()) !== "granted") {
        setMessage(
          "Notifications were not enabled. You can still read updates here.",
        );
        return;
      }
      const registration =
        await navigator.serviceWorker.getRegistration("/member");
      if (!registration)
        throw new Error("App registration is unavailable. Refresh and retry.");
      const raw = atob(publicKey.replace(/-/g, "+").replace(/_/g, "/"));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      const subscription =
        (await registration.pushManager.getSubscription()) ||
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: bytes,
        }));
      const r = await fetch("/api/member/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "subscribe", ...subscription.toJSON() }),
      });
      if (!r.ok) throw new Error("Could not save notification preference");
      setMessage("Notifications enabled on this device.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Push registration failed");
    }
  }
  async function unsubscribe() {
    const r = await fetch("/api/member/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "unsubscribe" }),
    });
    if (r.ok) {
      const registration =
        await navigator.serviceWorker?.getRegistration("/member");
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
      setMessage("Push disabled for your account.");
    }
  }
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">Notification inbox</h2>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void subscribe()}>Enable push</Button>
        <Button variant="outline" onClick={() => void unsubscribe()}>
          Disable push
        </Button>
        <Button
          variant="outline"
          onClick={async () => {
            const r = await fetch("/api/member/preferences", {
              method: "POST",
            });
            setMessage(
              r.ok
                ? "Automated WhatsApp messages disabled."
                : "Could not update WhatsApp preference.",
            );
          }}
        >
          Opt out of WhatsApp
        </Button>
      </div>
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {!items.length && (
        <p className="text-muted-foreground">No notifications yet.</p>
      )}
      {items.map((n) => (
        <article key={n.id} className="rounded-xl border p-4">
          <h3 className="font-semibold">{n.title}</h3>
          <p className="mt-2 whitespace-pre-wrap">{n.body}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {new Date(n.createdAt).toLocaleString()}
          </p>
          {!n.readAt && (
            <Button
              variant="outline"
              onClick={async () => {
                await fetch("/api/member/notifications", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "read", id: n.id }),
                });
                await load();
              }}
            >
              Mark read
            </Button>
          )}
        </article>
      ))}
    </section>
  );
}
