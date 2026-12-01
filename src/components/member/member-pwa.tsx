"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
type InstallEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
export function MemberPwa() {
  const [install, setInstall] = useState<InstallEvent | null>(null);
  useEffect(() => {
    if ("serviceWorker" in navigator)
      void navigator.serviceWorker
        .register("/member-sw.js", { scope: "/member" })
        .catch(() => undefined);
    const listener = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallEvent);
    };
    window.addEventListener("beforeinstallprompt", listener);
    return () => window.removeEventListener("beforeinstallprompt", listener);
  }, []);
  return (
    <details className="text-sm text-muted-foreground">
      <summary className="cursor-pointer">Install GymOS Member</summary>
      <p className="py-2">
        Android: browser menu → Install app. iPhone/iPad: Safari → Share → Add
        to Home Screen. An internet connection is required for your records.
      </p>
      {install && (
        <Button
          variant="outline"
          onClick={async () => {
            await install.prompt();
            await install.userChoice;
            setInstall(null);
          }}
        >
          Install app
        </Button>
      )}
    </details>
  );
}
