"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Building2, Loader2, Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type BranchItem = {
  id: string;
  name: string;
  address: string | null;
};

export function BranchLocationsCard({ canCreate }: { canCreate: boolean }) {
  const router = useRouter();
  const [branches, setBranches] = React.useState<BranchItem[]>([]);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [address, setAddress] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadBranches = React.useCallback(async () => {
    try {
      const res = await fetch("/api/gyms", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { gyms?: BranchItem[] };
      if (Array.isArray(data.gyms)) {
        setBranches(data.gyms);
      }
    } catch {
      /* ignore transient fetch error */
    }
  }, []);

  React.useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  async function handleCreateBranch(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);

    try {
      const payload: Record<string, string> = { name: name.trim() };
      if (slug.trim()) payload.slug = slug.trim().toLowerCase();
      if (address.trim()) payload.address = address.trim();
      if (phone.trim()) payload.phone = phone.trim();

      const res = await fetch("/api/gyms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        gym?: { id: string; name: string; canonicalPath?: string | null };
      };

      if (!res.ok) {
        setFeedback({
          type: "error",
          text: body.error ?? "Unable to create branch location.",
        });
        return;
      }

      setName("");
      setSlug("");
      setAddress("");
      setPhone("");
      setFeedback({
        type: "success",
        text: `Branch "${body.gym?.name ?? payload.name}" created.`,
      });
      await loadBranches();
      router.refresh();
    } catch {
      setFeedback({
        type: "error",
        text: "Network error while creating branch location.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="pt-4 border-t border-border space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h4 className="font-medium flex items-center gap-2">
            <Building2 className="h-4 w-4" />
            Branch locations ({branches.length})
          </h4>
          <p className="text-xs text-muted-foreground">
            Available locations follow your active subscription plan limits (`maxLocations`).
          </p>
        </div>
      </div>

      {branches.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {branches.map((branch) => (
            <li
              key={branch.id}
              className="rounded-md border border-border px-3 py-2 text-sm flex flex-col"
            >
              <span className="font-medium">{branch.name}</span>
              {branch.address && (
                <span className="text-xs text-muted-foreground">{branch.address}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {canCreate && (
        <form onSubmit={handleCreateBranch} className="space-y-3 rounded-lg border p-3">
          <p className="text-xs font-medium uppercase text-muted-foreground">
            Add branch location
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <Label htmlFor="branchName">Branch name</Label>
              <Input
                id="branchName"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Koramangala Branch"
                required
                minLength={2}
                maxLength={100}
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor="branchSlug">Branch URL slug (optional)</Label>
              <Input
                id="branchSlug"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="e.g. iron-koramangala"
                maxLength={50}
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor="branchAddress">Address (optional)</Label>
              <Input
                id="branchAddress"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                maxLength={300}
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor="branchPhone">Phone (optional)</Label>
              <Input
                id="branchPhone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={30}
                className="mt-1"
              />
            </div>
          </div>
          {feedback && (
            <div
              className={`text-xs flex flex-wrap items-center gap-2 ${
                feedback.type === "error"
                  ? "text-destructive"
                  : "text-emerald-600 dark:text-emerald-400"
              }`}
            >
              <span>{feedback.text}</span>
              {feedback.type === "error" && (
                <Link
                  href="/dashboard/billing"
                  className="font-semibold underline text-primary hover:opacity-80"
                >
                  Upgrade plan →
                </Link>
              )}
            </div>
          )}
          <Button type="submit" size="sm" disabled={submitting}>
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
            ) : (
              <Plus className="h-3.5 w-3.5 mr-1.5" />
            )}
            Add branch
          </Button>
        </form>
      )}
    </div>
  );
}
