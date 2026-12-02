"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
export function MemberAccessButton({ memberId }: { memberId: string }) {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function issue() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/members/member-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not issue access");
      setLink(location.origin + data.activationPath);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="space-y-2">
      <Button variant="outline" onClick={issue} disabled={loading}>
        {loading ? "Creating…" : "Issue member activation / reset link"}
      </Button>
      {link && (
        <div className="max-w-md rounded-lg border p-3 text-sm">
          <p>
            Share privately after verifying the member. Valid for one hour and
            one use. Previous sessions are revoked.
          </p>
          <input
            aria-label="Member activation link"
            className="mt-2 w-full rounded border p-2"
            readOnly
            value={link}
            onFocus={(e) => e.target.select()}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
