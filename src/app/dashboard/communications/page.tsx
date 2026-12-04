"use client";
import { FormEvent, useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SUPPORT_EMAIL, SUPPORT_WHATSAPP_URL } from "@/lib/site-config";
type State = {
  connection: {
    enabled: boolean;
    Sender: {
      enabled: boolean;
      provider: string;
      phoneNumberId: string | null;
      connectionStatus: string;
      sessionOnline: boolean;
      lastError: string | null;
    };
  } | null;
  paidPlanAvailable: boolean;
  accessAvailable?: boolean;
  workerOnline: boolean;
  qrImage: string | null;
  used: number;
  remaining: number;
  members: { id: string; name: string; phone: string }[];
  consents: { memberId: string; optedIn: boolean }[];
  messages: {
    id: string;
    memberId: string;
    status: string;
    errorCode: string | null;
  }[];
};
export default function CommunicationsPage() {
  const [data, setData] = useState<State | null>(null);
  const accessAvailable = data?.accessAvailable ?? data?.paidPlanAvailable ?? false;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [memberId, setMemberId] = useState("");
  const [manual, setManual] = useState("");
  const [key, setKey] = useState("");
  const load = useCallback(async () => {
    try {
      const r = await fetch(
        `/api/communications/whatsapp?search=${encodeURIComponent(search)}`,
        { cache: "no-store" },
      );
      const j = await r.json();
      if (!r.ok)
        throw new Error(
          typeof j.error === "string" ? j.error : "Owner access required",
        );
      setData(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection failed");
    }
  }, [search]);
  useEffect(() => {
    setKey(crypto.randomUUID());
  }, []);
  useEffect(() => {
    const initial = setTimeout(() => void load(), 250);
    const interval = setInterval(() => void load(), 3000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [load]);
  async function action(payload: object, success: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/communications/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await r.json();
      if (!r.ok)
        throw new Error(
          typeof j.error === "string" ? j.error : "Request failed",
        );
      if (j.url) setManual(j.url);
      setNotice(success);
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
      return false;
    } finally {
      setBusy(false);
    }
  }
  function fields(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    return new FormData(e.currentTarget);
  }
  const sender = data?.connection?.Sender;
  const connected =
    !!data?.workerOnline &&
    sender?.enabled &&
    sender.sessionOnline &&
    sender.connectionStatus === "CONNECTED";
  const consent = data?.consents.find((c) => c.memberId === memberId)?.optedIn;
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-8 motion-safe:animate-[dashboard-enter_180ms_ease-out]">
      <header>
        <h1 className="text-2xl font-semibold">WhatsApp messages</h1>
        <p className="mt-2 text-muted-foreground">
          Connect your gym number, select a member and send a message.
        </p>
      </header>
      {error && (
        <p role="alert" className="rounded-lg border border-destructive p-4">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border bg-muted/30 p-4">
          {notice}
        </p>
      )}
      {data && !accessAvailable && (
        <section className="rounded-lg border p-5">
          <h2 className="font-semibold">Activate a trial or paid plan</h2>
          <p className="my-2">
            WhatsApp connection and automatic messages are available with an
            active 48-hour free trial or paid subscription.
          </p>
          <Link href="/dashboard/billing" className="underline">
            Choose a plan
          </Link>
        </section>
      )}
      <section className="space-y-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">1. Connect WhatsApp</h2>
        <p>
          <span className="font-medium">Status: </span>
          {connected
            ? `Connected · +${sender?.phoneNumberId}`
            : !data?.workerOnline
              ? "Worker offline — connection is unavailable"
              : sender?.connectionStatus?.replaceAll("_", " ") ||
                "Not connected"}
        </p>
        {sender?.lastError && (
          <p className="text-sm">
            {sender.lastError === "RELINK_REQUIRED"
              ? "WhatsApp signed this device out. Connect again to scan a fresh QR."
              : "Connection needs attention. Reconnect or contact support."}
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          This uses an unofficial WhatsApp linked device. WhatsApp may restrict
          or ban the number. Use it only for messages members have agreed to
          receive.
        </p>
        {!connected && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              const f = fields(e);
              void action(
                { action: "connect-qr", acceptRisk: f.get("risk") === "on" },
                "Connection requested. The QR will appear here when ready.",
              );
            }}
          >
            <label className="flex items-start gap-2 text-sm">
              <input name="risk" type="checkbox" required className="mt-1" />I
              own this number and accept the restriction or ban risk.
            </label>
            <Button
              disabled={busy || !accessAvailable || !data?.workerOnline}
            >
              Connect / refresh QR
            </Button>
          </form>
        )}
        {data?.qrImage && (
          <div className="space-y-2">
            <Image
              src={data.qrImage}
              alt="Scan this QR with WhatsApp Linked devices"
              width={280}
              height={280}
              unoptimized
            />
            <p className="text-sm">
              On your phone: WhatsApp → Linked devices → Link a device. Keep
              this page open; the QR refreshes automatically.
            </p>
          </div>
        )}
        {sender && (
          <div className="flex flex-wrap gap-2">
            {["pause", "resume", "disconnect"].map((command) => (
              <Button
                key={command}
                variant="outline"
                disabled={
                  busy || (command === "resume" && !accessAvailable)
                }
                onClick={() =>
                  void action(
                    { action: "control", command },
                    command === "disconnect"
                      ? "This branch is disconnected. The linked device is removed when no other branch uses it."
                      : `Messages ${command === "pause" ? "paused" : "resumed"}.`,
                  )
                }
              >
                {command === "pause"
                  ? "Pause sending"
                  : command === "resume"
                    ? "Resume sending"
                    : "Disconnect"}
              </Button>
            ))}
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          {data?.used || 0} / 45 automated attempts today ·{" "}
          {data?.remaining || 0} remaining. Minimum 30 seconds between messages;
          branches sharing a number share its limit.
        </p>
      </section>
      <section className="space-y-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">2. Choose a member</h2>
        <Input
          aria-label="Find member"
          placeholder="Search name or phone"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Member"
          className="w-full cursor-pointer appearance-auto rounded-md border border-input bg-background px-3 py-2.5 text-sm text-foreground [&_option]:bg-card [&_option]:text-foreground"
          value={memberId}
          onChange={(e) => setMemberId(e.target.value)}
        >
          <option value="">Select member</option>
          {data?.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} · {m.phone}
            </option>
          ))}
        </select>
        {memberId && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              const f = fields(e);
              void action(
                {
                  action: "consent",
                  memberId,
                  optedIn: f.get("consent") === "on",
                  source: f.get("source"),
                },
                "Member messaging preference saved.",
              );
            }}
          >
            <p className="text-sm">
              Current preference:{" "}
              {consent ? "Opted in" : "No consent recorded / opted out"}
            </p>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="consent"
                key={`${memberId}:${consent}`}
                defaultChecked={consent}
              />
              Member agreed to receive WhatsApp messages. Uncheck to
              unsubscribe.
            </label>
            <Input
              name="source"
              aria-label="Consent record"
              placeholder="When and how the member agreed"
              minLength={5}
              maxLength={200}
              required
            />
            <Button variant="outline" disabled={busy}>
              Save preference
            </Button>
          </form>
        )}
      </section>
      <section className="space-y-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">3. Write and send</h2>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            const f = fields(e);
            const scheduledAt = f.get("scheduledAt")
              ? new Date(String(f.get("scheduledAt"))).toISOString()
              : undefined;
            if (
              await action(
                {
                  action: "queue",
                  memberId,
                  message: f.get("message"),
                  parameters: [],
                  idempotencyKey: key,
                  scheduledAt,
                  expiresAt: new Date(
                    (scheduledAt ? Date.parse(scheduledAt) : Date.now()) +
                      86400000,
                  ).toISOString(),
                },
                "Message queued. Check the status below for the sending result.",
              )
            )
              setKey(crypto.randomUUID());
          }}
        >
          <textarea
            name="message"
            aria-label="WhatsApp message"
            placeholder="Write your message"
            required
            maxLength={4000}
            className="min-h-32 w-full rounded-md border p-3"
          />
          <label className="block text-sm">
            Send later (optional)
            <Input name="scheduledAt" type="datetime-local" />
          </label>
          <Button
            disabled={
              busy ||
              !connected ||
              !consent ||
              !accessAvailable ||
              !data?.connection?.enabled ||
              !data.remaining
            }
          >
            Send message
          </Button>
          <p className="text-xs text-muted-foreground">
            Unsent messages expire after 24 hours. A queued message is not a
            delivery confirmation.
          </p>
        </form>
        <details>
          <summary className="cursor-pointer text-sm underline">
            Open WhatsApp and send manually
          </summary>
          <form
            className="mt-3 space-y-3"
            onSubmit={(e) => {
              const f = fields(e);
              void action(
                { action: "manual", memberId, message: f.get("message") },
                "Open the link to review and send from WhatsApp.",
              );
            }}
          >
            <textarea
              name="message"
              aria-label="Manual message"
              required
              maxLength={4000}
              className="min-h-24 w-full rounded-md border p-3"
            />
            <Button variant="outline" disabled={busy || !memberId}>
              Prepare message
            </Button>
          </form>
          {manual && (
            <a
              href={manual}
              target="_blank"
              rel="noreferrer"
              className="mt-3 block underline"
            >
              Open in WhatsApp
            </a>
          )}
        </details>
      </section>
      <section className="rounded-lg border p-5">
        <h2 className="mb-3 text-lg font-semibold">Recent messages</h2>
        {!data?.messages.length && (
          <p className="text-sm text-muted-foreground">No messages yet.</p>
        )}
        <ul className="divide-y">
          {data?.messages.map((m) => (
            <li
              key={m.id}
              className="flex items-center justify-between gap-3 py-3 text-sm"
            >
              <span>
                {data.members.find((p) => p.id === m.memberId)?.name ||
                  "Member"}
                <span className="ml-2 text-muted-foreground">
                  {m.status}
                  {m.errorCode ? ` · ${m.errorCode}` : ""}
                </span>
              </span>
              {["PENDING", "SCHEDULED", "PAUSED"].includes(m.status) && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void action(
                      { action: "control", command: "cancel", messageId: m.id },
                      "Message cancelled.",
                    )
                  }
                >
                  Cancel
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <p className="text-sm">
        Need help?{" "}
        <a
          href={SUPPORT_WHATSAPP_URL}
          target="_blank"
          rel="noreferrer"
          className="underline"
        >
          WhatsApp support
        </a>{" "}
        ·{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="underline">
          {SUPPORT_EMAIL}
        </a>
      </p>
    </div>
  );
}
