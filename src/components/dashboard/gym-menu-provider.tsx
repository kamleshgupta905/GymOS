"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  defaultGymMenu,
  type GymMenuPreferences,
  type MenuFeature,
} from "@/lib/gym-menu";

const MenuContext = React.createContext({
  gymId: null as string | null,
  preferences: defaultGymMenu(),
  save: async (_preferences: GymMenuPreferences): Promise<void> => {
    throw new Error("No gym selected");
  },
});
export function GymMenuProvider({
  gymId,
  initialPreferences,
  children,
}: {
  gymId: string | null;
  initialPreferences: GymMenuPreferences;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [preferences, setPreferences] = React.useState(initialPreferences);
  const version = React.useRef(0);
  React.useEffect(
    () => setPreferences(initialPreferences),
    [initialPreferences],
  );
  React.useEffect(() => {
    if (!gymId) return;
    const controller = new AbortController();
    const refresh = () => {
      const requestedVersion = version.current;
      void fetch(`/api/settings/menu?gymId=${encodeURIComponent(gymId)}`, {
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (res) => {
          if (res.ok) {
            const data = await res.json();
            if (data.gymId === gymId && requestedVersion === version.current)
              setPreferences(data.preferences);
          }
        })
        .catch(() => {
          /* Keep the last saved menu while offline. */
        });
    };
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [gymId]);
  const save = React.useCallback(
    async (next: GymMenuPreferences) => {
      if (!gymId) throw new Error("Select a gym first");
      version.current++;
      const res = await fetch(
        `/api/settings/menu?gymId=${encodeURIComponent(gymId)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ preferences: next }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "Menu options could not be saved",
        );
      version.current++;
      setPreferences(data.preferences);
      router.refresh();
    },
    [gymId, router],
  );
  return (
    <MenuContext.Provider value={{ gymId, preferences, save }}>
      {children}
    </MenuContext.Provider>
  );
}
export const useGymMenu = () => React.useContext(MenuContext);
export function MenuFeatureVisible({
  feature,
  children,
}: {
  feature: MenuFeature;
  children: React.ReactNode;
}) {
  const { preferences } = useGymMenu();
  return preferences[feature] ? children : null;
}
