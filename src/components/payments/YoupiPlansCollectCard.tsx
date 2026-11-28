"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SelectNative } from "@/components/ui/select-native";
import { YoupiCheckoutButton } from "./YoupiCheckoutButton";

interface PlanItem {
  id: string;
  name: string;
  durationDays: number;
  price: string | number;
  isActive: boolean;
}

interface MemberItem {
  id: string;
  name: string;
  phone: string;
}

export function YoupiPlansCollectCard({ plans }: { plans: PlanItem[] }) {
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [memberId, setMemberId] = useState("");
  const [planId, setPlanId] = useState("");

  useEffect(() => {
    fetch("/api/members?limit=50")
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        const list = Array.isArray(res) ? res : Array.isArray(res?.members) ? res.members : Array.isArray(res?.data) ? res.data : [];
        setMembers(list);
        if (list[0]?.id) setMemberId((curr) => curr || list[0].id);
      })
      .catch(() => {});
  }, []);

  const activePlans = plans.filter((p) => p.isActive);
  const selectedPlan = activePlans.find((p) => p.id === planId) ?? activePlans[0] ?? null;
  const selectedMember = members.find((m) => m.id === memberId) ?? null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Instant Plan Checkout (YouPI-PG)</CardTitle>
        <CardDescription>
          Collect live UPI membership payment directly against any active plan with automatic webhook activation.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="block text-xs font-medium mb-1">Member</label>
            <SelectNative
              value={memberId}
              onChange={(e) => setMemberId(e.target.value)}
              className="w-full"
            >
              <option value="">Select member</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.phone})
                </option>
              ))}
            </SelectNative>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Membership Plan</label>
            <SelectNative
              value={selectedPlan?.id || ""}
              onChange={(e) => setPlanId(e.target.value)}
              className="w-full"
            >
              {activePlans.length === 0 && <option value="">No active plans</option>}
              {activePlans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.durationDays}d) — ₹{Number(p.price).toLocaleString("en-IN")}
                </option>
              ))}
            </SelectNative>
          </div>
        </div>

        <YoupiCheckoutButton
          memberId={memberId}
          planId={selectedPlan?.id || ""}
          amount={Number(selectedPlan?.price ?? 0)}
          customerName={selectedMember?.name}
          customerPhone={selectedMember?.phone}
          disabled={!memberId || !selectedPlan}
        />
      </CardContent>
    </Card>
  );
}
