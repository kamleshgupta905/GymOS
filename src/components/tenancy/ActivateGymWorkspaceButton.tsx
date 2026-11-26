"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

type ActivateGymWorkspaceButtonProps = {
  gymId: string;
  targetPath: string;
  label: string;
  autoSyncContext?: boolean;
  variant?: "default" | "outline" | "secondary";
  className?: string;
  children?: React.ReactNode;
};

export function ActivateGymWorkspaceButton({
  gymId,
  targetPath,
  label,
  autoSyncContext = false,
  variant = "default",
  className,
  children,
}: ActivateGymWorkspaceButtonProps) {
  const router = useRouter();
  const [navigating, setNavigating] = useState(false);

  useEffect(() => {
    if (!autoSyncContext) return;
    void fetch("/api/gym-context", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gymId }),
    }).catch(() => undefined);
  }, [autoSyncContext, gymId]);

  const handleOpen = async () => {
    setNavigating(true);
    try {
      const res = await fetch("/api/gym-context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gymId }),
      });
      if (!res.ok) {
        setNavigating(false);
        return;
      }
      router.push(targetPath);
      router.refresh();
    } catch {
      setNavigating(false);
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      disabled={navigating}
      onClick={handleOpen}
      className={className}
    >
      {navigating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : children}
      {label}
    </Button>
  );
}
