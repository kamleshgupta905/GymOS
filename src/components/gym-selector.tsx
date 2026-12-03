"use client";

import * as React from "react";
import { SelectNative } from "@/components/ui/select-native";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

export type GymOption = { id: string; name: string; address: string | null };

export function GymSelector({
  initialGyms,
  initialGymId,
}: {
  initialGyms: GymOption[];
  initialGymId: string | null;
}) {
  const [gyms, setGyms] = React.useState(initialGyms);
  const [value, setValue] = React.useState(initialGymId ?? "");
  const [switching, setSwitching] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/gyms");
        if (!res.ok) return;
        const data = (await res.json()) as { gyms?: GymOption[] };
        if (!cancelled && Array.isArray(data.gyms)) {
          setGyms(data.gyms);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    setValue(initialGymId ?? "");
  }, [initialGymId]);

  const onChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value;
    if (!next || switching) return;
    setValue(next);
    setSwitching(true);
    try {
      const res = await fetch("/api/gym-context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gymId: next }),
      });
      if (res.ok) {
        // Start a fresh dashboard session so no cached list from the previous branch is shown.
        window.location.reload();
        return;
      } else {
        throw new Error("Branch switch failed");
      }
    } catch {
      setValue(initialGymId ?? "");
      toast.error("Could not switch branches. Try again.");
      setSwitching(false);
    }
  };

  if (gyms.length < 2) {
    return null;
  }

  const selectId = "gym-location-select";

  return (
    <div className="flex min-w-0 max-w-28 flex-col sm:max-w-44 md:max-w-56">
      <Label htmlFor={selectId} className="sr-only">
        Active gym location
      </Label>
      <SelectNative
        id={selectId}
        value={value || gyms[0]?.id || ""}
        onChange={onChange}
        aria-label="Active gym location"
        disabled={switching}
      >
        {gyms.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </SelectNative>
    </div>
  );
}
