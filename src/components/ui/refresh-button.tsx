"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

interface RefreshButtonProps {
  onRefresh?: () => Promise<void> | void;
  className?: string;
  compact?: boolean;
}

export function RefreshButton({ onRefresh, className = "", compact = false }: RefreshButtonProps) {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const router = useRouter();

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      if (onRefresh) {
        await onRefresh();
      }
      router.refresh();
    } catch {
      toast.error("Could not refresh. Try again.");
    } finally { setIsRefreshing(false); }
  };

  return (
    <button
      onClick={handleRefresh}
      type="button"
      disabled={isRefreshing}
      className={`inline-flex items-center justify-center gap-2 rounded-lg border bg-card text-foreground transition-colors hover:bg-muted disabled:opacity-50 ${compact ? "size-10" : "px-3 py-2 text-sm font-medium"} ${className}`}
      title="Refresh"
      aria-label="Refresh"
    >
      <RefreshCw aria-hidden="true" className={`size-4 ${isRefreshing ? 'motion-safe:animate-spin' : ''}`} />
      {compact ? null : "Refresh"}
    </button>
  );
}
