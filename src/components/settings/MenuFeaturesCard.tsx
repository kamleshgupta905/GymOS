"use client";
import { useState } from "react";
import { MENU_FEATURES } from "@/lib/gym-menu";
import { useGymMenu } from "@/components/dashboard/gym-menu-provider";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function MenuFeaturesCard() {
  const { gymId, preferences, save } = useGymMenu();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function toggle(
    id: (typeof MENU_FEATURES)[number]["id"],
    enabled: boolean,
  ) {
    setBusy(true);
    setMessage("");
    try {
      await save({ ...preferences, [id]: enabled });
      setMessage("Menu updated.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save menu options",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Choose your menu options</CardTitle>
        <CardDescription>
          Turn on the features your gym uses. Changes save automatically for
          this gym. Turning a menu off keeps your records saved.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <p className="mb-4 text-sm text-muted-foreground">
          Home, Settings and your subscription stay available.
        </p>
        <div className="grid gap-x-6 sm:grid-cols-2">
          {MENU_FEATURES.map((feature) => (
            <label
              key={feature.id}
              htmlFor={`menu-${feature.id}`}
              className="flex cursor-pointer items-center justify-between gap-4 border-b py-3 text-sm"
            >
              <span>{feature.label}</span>
              <button
                type="button"
                role="switch"
                id={`menu-${feature.id}`}
                aria-checked={preferences[feature.id]}
                aria-label={feature.label}
                disabled={busy || !gymId}
                onClick={() =>
                  void toggle(feature.id, !preferences[feature.id])
                }
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${preferences[feature.id] ? "bg-primary" : "bg-slate-300"}`}
              >
                <span
                  className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${preferences[feature.id] ? "translate-x-5" : "translate-x-0"}`}
                />
              </button>
            </label>
          ))}
        </div>
        <p role="status" aria-live="polite" className="mt-3 text-sm">
          {busy ? "Saving…" : message}
        </p>
      </CardContent>
    </Card>
  );
}
