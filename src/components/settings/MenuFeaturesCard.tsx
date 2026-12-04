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
  const [pendingCount, setPendingCount] = useState(0);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function toggle(
    id: (typeof MENU_FEATURES)[number]["id"],
    enabled: boolean,
  ) {
    setPendingCount((c) => c + 1);
    setMessage(null);
    try {
      await save({ ...preferences, [id]: enabled });
      setMessage({ type: "ok", text: "Menu preferences saved." });
    } catch (error) {
      setMessage({
        type: "err",
        text: error instanceof Error ? error.message : "Could not save menu options",
      });
    } finally {
      setPendingCount((c) => Math.max(0, c - 1));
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
          {MENU_FEATURES.map((feature) => {
            const active = preferences[feature.id];
            return (
              <label
                key={feature.id}
                htmlFor={`menu-${feature.id}`}
                className="flex cursor-pointer items-center justify-between gap-4 border-b py-3 text-sm transition-colors hover:bg-muted/30 px-1 rounded-md"
              >
                <span className="select-none font-medium text-foreground/90">{feature.label}</span>
                <button
                  type="button"
                  role="switch"
                  id={`menu-${feature.id}`}
                  aria-checked={active}
                  aria-label={feature.label}
                  disabled={!gymId}
                  onClick={() => void toggle(feature.id, !active)}
                  className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${
                    active ? "bg-primary" : "bg-slate-300"
                  }`}
                >
                  <span
                    className={`pointer-events-none absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      active ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </label>
            );
          })}
        </div>
        <p
          role="status"
          aria-live="polite"
          className={`mt-3 min-h-5 text-xs font-medium ${
            message?.type === "err" ? "text-rose-600" : "text-muted-foreground"
          }`}
        >
          {pendingCount > 0 ? "Saving…" : message?.text ?? ""}
        </p>
      </CardContent>
    </Card>
  );
}
