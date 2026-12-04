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
  const snapshotRef = React.useRef(initialPreferences);
  const version = React.useRef(0);
  const pendingRef = React.useRef(0);
  const saveQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const refreshTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastGymIdRef = React.useRef(gymId);

  React.useEffect(() => {
    const gymChanged = lastGymIdRef.current !== gymId;
    lastGymIdRef.current = gymId;
    if (gymChanged || pendingRef.current === 0) {
      snapshotRef.current = initialPreferences;
      setPreferences(initialPreferences);
    }
  }, [gymId, initialPreferences]);

  React.useEffect(() => {
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (!gymId) return;
    const controller = new AbortController();
    const refresh = () => {
      if (pendingRef.current > 0) return;
      const requestedVersion = version.current;
      void fetch(`/api/settings/menu?gymId=${encodeURIComponent(gymId)}`, {
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (res) => {
          if (res.ok) {
            const data = await res.json();
            if (
              data.gymId === gymId &&
              requestedVersion === version.current &&
              pendingRef.current === 0
            ) {
              snapshotRef.current = data.preferences;
              setPreferences(data.preferences);
            }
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
      const previous = snapshotRef.current;
      snapshotRef.current = next;
      setPreferences(next);
      version.current++;
      pendingRef.current++;

      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }

      const task = saveQueueRef.current.then(async () => {
        try {
          const res = await fetch(
            `/api/settings/menu?gymId=${encodeURIComponent(gymId)}`,
            {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ preferences: next }),
            },
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(
              typeof data.error === "string"
                ? data.error
                : "Menu options could not be saved",
            );
          }
          if (pendingRef.current === 1 && data.preferences) {
            snapshotRef.current = data.preferences;
            setPreferences(data.preferences);
          }
        } catch (error) {
          if (pendingRef.current === 1) {
            snapshotRef.current = previous;
            setPreferences(previous);
          }
          throw error;
        } finally {
          pendingRef.current = Math.max(0, pendingRef.current - 1);
          if (pendingRef.current === 0) {
            refreshTimerRef.current = setTimeout(() => {
              router.refresh();
            }, 350);
          }
        }
      });

      saveQueueRef.current = task.catch(() => {});
      return task;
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
