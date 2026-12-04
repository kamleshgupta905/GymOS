"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
type Data = {
  memberships: {
    id: string;
    gymId: string;
    role: string;
    User: { name: string };
    BranchAssignments: { gymId: string }[];
  }[];
  branches: { id: string; name: string }[];
};
export default function StaffAccessPage() {
  const [data, setData] = useState<Data | null>(null);
  const [selected, setSelected] = useState("");
  const [grants, setGrants] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void fetch("/api/staff/branches", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok)
          throw new Error(
            typeof j.error === "string"
              ? j.error
              : "Account-wide admin access required",
          );
        setData(j);
      })
      .catch((e) => setMessage(e.message));
  }, []);
  const membership = data?.memberships.find((m) => m.id === selected);
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <h1 className="text-3xl font-semibold">Staff branch access</h1>
      <p className="text-muted-foreground">
        Assign additional branches within your business. Existing primary branch
        and role remain effective. Account-wide staff already have access to all
        branches.
      </p>
      {message && <p role="status">{message}</p>}
      {data && (
        <>
          <label className="block space-y-2">
            <span>Branch-scoped staff member</span>
            <select
              className="w-full cursor-pointer appearance-auto rounded-md border border-input bg-background px-3 py-2.5 text-sm text-foreground [&_option]:bg-card [&_option]:text-foreground"
              value={selected}
              onChange={(e) => {
                const m = data.memberships.find((m) => m.id === e.target.value);
                setSelected(e.target.value);
                setGrants(m?.BranchAssignments.map((b) => b.gymId) || []);
              }}
            >
              <option value="">Select staff</option>
              {data.memberships.map((m) => (
                <option value={m.id} key={m.id}>
                  {m.User.name} · {m.role}
                </option>
              ))}
            </select>
          </label>
          {membership && (
            <form
              className="space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  const r = await fetch("/api/staff/branches", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      membershipId: selected,
                      gymIds: grants,
                    }),
                  });
                  if (!r.ok) throw new Error("Could not save branch access");
                  setMessage("Branch access saved.");
                } catch (error) {
                  setMessage(
                    error instanceof Error ? error.message : "Request failed",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <fieldset className="space-y-3">
                <legend className="mb-3 font-semibold">
                  Authorized branches
                </legend>
                {data.branches.map((b) => (
                  <label
                    className="flex min-h-11 items-center gap-3 rounded-lg border p-3"
                    key={b.id}
                  >
                    <input
                      type="checkbox"
                      disabled={b.id === membership.gymId}
                      checked={
                        b.id === membership.gymId || grants.includes(b.id)
                      }
                      onChange={(e) =>
                        setGrants((current) =>
                          e.target.checked
                            ? [...current, b.id]
                            : current.filter((id) => id !== b.id),
                        )
                      }
                    />
                    {b.name}
                    {b.id === membership.gymId && " (primary)"}
                  </label>
                ))}
              </fieldset>
              <Button disabled={busy}>
                {busy ? "Saving…" : "Save branch access"}
              </Button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
