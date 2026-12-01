"use client";
import { FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
type State = {
  connection: {
    enabled: boolean;
    Sender: { enabled: boolean; phoneNumberId: string };
  } | null;
  used: number;
  remaining: number;
  workerLastSeenAt: string | null;
  messages: {
    id: string;
    memberId: string;
    status: string;
    templateName: string;
    errorCode: string | null;
  }[];
  templates: {
    id: string;
    name: string;
    isApproved: boolean;
    metaTemplateName: string | null;
  }[];
};
export default function CommunicationsPage() {
  const [data, setData] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");
  const [key, setKey] = useState("");
  async function load() {
    try {
      const r = await fetch("/api/communications/whatsapp", {
        cache: "no-store",
      });
      const j = await r.json();
      if (!r.ok)
        throw new Error(
          typeof j.error === "string" ? j.error : "Owner access required",
        );
      setData(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection failed");
    }
  }
  useEffect(() => {
    setKey(crypto.randomUUID());
    void load();
    const t = setInterval(() => void load(), 15000);
    return () => clearInterval(t);
  }, []);
  async function action(payload: object) {
    setBusy(true);
    setError("");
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
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
      return false;
    } finally {
      setBusy(false);
    }
  }
  function fields(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return new FormData(event.currentTarget);
  }
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
      <header>
        <p className="text-sm uppercase tracking-widest text-muted-foreground">
          GymOS communications
        </p>
        <h1 className="mt-2 text-3xl font-semibold">WhatsApp</h1>
        <p className="mt-3 text-muted-foreground">
          Free manual Click-to-Chat and optional official Business API
          automation. API messaging can incur Meta charges.
        </p>
      </header>
      {error && (
        <p role="alert" className="rounded-lg border border-destructive p-4">
          {error}
        </p>
      )}
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <section className="rounded-xl border p-5">
              <h2>Connection</h2>
              <p className="mt-2 text-xl font-semibold">
                {data.connection?.enabled && data.connection.Sender.enabled
                  ? "Enabled"
                  : "Paused / unconfigured"}
              </p>
              <p className="text-sm text-muted-foreground">
                {data.connection?.Sender.phoneNumberId}
              </p>
            </section>
            <section className="rounded-xl border p-5">
              <h2>Daily automated usage</h2>
              <p className="mt-2 text-3xl font-semibold">{data.used} / 45</p>
              <p>{data.remaining} available across gym and shared-sender limits · resets midnight IST</p>
            </section>
            <section className="rounded-xl border p-5">
              <h2>Worker</h2>
              <p className="mt-2">
                {data.workerLastSeenAt
                  ? `Last heartbeat ${new Date(data.workerLastSeenAt).toLocaleString()}`
                  : "Not connected"}
              </p>
              <p className="text-sm text-muted-foreground">
                30-second minimum sending interval
              </p>
            </section>
          </div>
          <div className="flex flex-wrap gap-3">
            {["pause", "resume", "disconnect"].map((command) => (
              <Button
                variant="outline"
                key={command}
                disabled={busy || !data.connection}
                onClick={() => void action({ action: "control", command })}
              >
                {command}
              </Button>
            ))}
          </div>
        </>
      )}
      <section className="rounded-xl border p-5">
        <h2 className="text-xl font-semibold">Manual messaging · free</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Opens WhatsApp for you to review and send. No automated send is
          performed.
        </p>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            const f = fields(e);
            void action({
              action: "manual",
              memberId: f.get("memberId"),
              message: f.get("message"),
            });
          }}
        >
          <Input
            name="memberId"
            placeholder="Member ID"
            aria-label="Member ID"
            required
          />
          <textarea
            name="message"
            aria-label="Message"
            placeholder="Message"
            required
            maxLength={4000}
            className="min-h-24 rounded-md border p-3"
          />
          <Button disabled={busy}>Prepare Click-to-Chat</Button>
        </form>
        {manual && (
          <a
            href={manual}
            rel="noreferrer"
            target="_blank"
            className="mt-4 block underline"
          >
            Review in WhatsApp
          </a>
        )}
      </section>
      <details className="rounded-xl border p-5">
        <summary className="cursor-pointer text-xl font-semibold">
          Configure official API
        </summary>
        <p className="my-3 text-sm">
          Use your Meta phone number ID and access token. The token is encrypted
          on the server and is never returned. No test message is sent.
          Experimental linked-device QR is unavailable until compatibility and
          terms are reviewed.
        </p>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            const f = fields(e);
            void action({
              action: "configure",
              phoneNumberId: f.get("phoneNumberId"),
              accessToken: f.get("accessToken"),
              approveCharges: f.get("approveCharges") === "on",
            });
          }}
        >
          <Input
            name="phoneNumberId"
            aria-label="Meta phone number ID"
            placeholder="Meta phone number ID"
            required
          />
          <Input
            name="accessToken"
            type="password"
            autoComplete="off"
            aria-label="Meta access token"
            placeholder="Meta access token"
            required
          />
          <label className="flex gap-3 text-sm">
            <input type="checkbox" name="approveCharges" required />I approve
            provider charges for this gym and have configured approved
            templates.
          </label>
          <Button disabled={busy}>Save encrypted connection</Button>
        </form>
      </details>
      <section className="rounded-xl border p-5">
        <h2 className="mb-4 text-xl font-semibold">Member consent</h2>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            const f = fields(e);
            void action({
              action: "consent",
              memberId: f.get("memberId"),
              source: f.get("source"),
              optedIn: f.get("optedIn") === "on",
            });
          }}
        >
          <Input
            name="memberId"
            required
            placeholder="Member ID"
            aria-label="Consent member ID"
          />
          <Input
            name="source"
            required
            minLength={5}
            placeholder="Consent evidence / source"
            aria-label="Consent source"
          />
          <label className="flex gap-3">
            <input type="checkbox" name="optedIn" />
            Member has opted in (uncheck to unsubscribe)
          </label>
          <Button disabled={busy}>Record consent</Button>
        </form>
      </section>
      <section className="rounded-xl border p-5">
        <h2 className="mb-4 text-xl font-semibold">
          Schedule approved template
        </h2>
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            const f = fields(e);
            if (
              await action({
                action: "queue",
                memberId: f.get("memberId"),
                templateId: f.get("templateId"),
                parameters: String(f.get("parameters") || "")
                  .split("\n")
                  .filter(Boolean),
                idempotencyKey: key,
                expiresAt: new Date(String(f.get("expiresAt"))).toISOString(),
                ...(f.get("scheduledAt")
                  ? {
                      scheduledAt: new Date(
                        String(f.get("scheduledAt")),
                      ).toISOString(),
                    }
                  : {}),
              })
            )
              setKey(crypto.randomUUID());
          }}
        >
          <Input
            name="memberId"
            placeholder="Member ID"
            aria-label="Recipient member ID"
            required
          />
          <select
            name="templateId"
            aria-label="Approved template"
            required
            className="rounded-md border bg-background p-3"
          >
            <option value="">Choose approved template</option>
            {data?.templates
              .filter((t) => t.isApproved && t.metaTemplateName)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
          <textarea
            name="parameters"
            aria-label="Template parameters"
            placeholder="Template body variables, one per line"
            className="rounded-md border p-3"
          />
          <label>
            Schedule (local time; optional)
            <Input name="scheduledAt" type="datetime-local" />
          </label>
          <label>
            Expires (local time)
            <Input name="expiresAt" type="datetime-local" required />
          </label>
          <Button disabled={busy}>Confirm and queue message</Button>
        </form>
      </section>
      <section className="rounded-xl border p-5">
        <h2 className="mb-4 text-xl font-semibold">
          Member inbox announcement
        </h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Stored in each member’s inbox; Web Push is attempted when configured.
          Delivery is not guaranteed.
        </p>
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            const f = fields(e);
            setError("");
            try {
              const r = await fetch("/api/communications/notifications", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  memberIds: String(f.get("memberIds"))
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                  title: f.get("title"),
                  body: f.get("body"),
                  dedupeKey: key,
                }),
              });
              if (!r.ok) throw new Error("Announcement could not be created");
              setKey(crypto.randomUUID());
              setError("Announcement created in member inboxes.");
            } catch (error) {
              setError(
                error instanceof Error ? error.message : "Request failed",
              );
            }
          }}
        >
          <Input
            name="memberIds"
            required
            placeholder="Member IDs, separated by commas"
            aria-label="Announcement recipients"
          />
          <Input
            name="title"
            required
            maxLength={100}
            placeholder="Title"
            aria-label="Announcement title"
          />
          <textarea
            name="body"
            required
            maxLength={2000}
            placeholder="Announcement"
            aria-label="Announcement"
            className="rounded-md border p-3"
          />
          <Button>Confirm announcement</Button>
        </form>
      </section>
      <section className="rounded-xl border p-5">
        <h2 className="text-xl font-semibold">Recent queue</h2>
        {data?.messages.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className="py-3">Member</th>
                  <th>Template</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {data.messages.map((m) => (
                  <tr key={m.id} className="border-t">
                    <td className="py-3">{m.memberId}</td>
                    <td>{m.templateName}</td>
                    <td>
                      {m.status}
                      {m.errorCode && <p>{m.errorCode}</p>}
                    </td>
                    <td>
                      {["PENDING", "SCHEDULED", "PAUSED"].includes(
                        m.status,
                      ) && (
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void action({
                              action: "control",
                              command: "cancel",
                              messageId: m.id,
                            })
                          }
                        >
                          Cancel
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-4 text-muted-foreground">No messages queued.</p>
        )}
      </section>
    </div>
  );
}
