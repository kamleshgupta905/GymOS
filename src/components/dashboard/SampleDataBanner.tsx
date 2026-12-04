"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, Trash2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { triggerMemberUpdate } from "@/lib/sidebar-events";

export function SampleDataBanner({ initialActive }: { initialActive: boolean }) {
  const router = useRouter();
  const [visible, setVisible] = React.useState(initialActive);
  const [clearing, setClearing] = React.useState(false);

  if (!visible) return null;

  async function handleClear() {
    setClearing(true);
    try {
      const res = await fetch("/api/workspace/sample-data", {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Could not clear sample data");
      setVisible(false);
      triggerMemberUpdate();
      router.refresh();
    } catch {
      toast.error("Could not clear sample data. Try again.");
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
      <div className="flex items-start sm:items-center gap-2.5 text-foreground">
        <div className="mt-0.5 sm:mt-0 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-500">
          <FlaskConical className="h-4 w-4" />
        </div>
        <p className="text-xs sm:text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Sample data</span>
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={clearing}
        onClick={handleClear}
        className="shrink-0 border-emerald-500/35 hover:bg-emerald-500/15"
      >
        {clearing ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
            Clearing...
          </>
        ) : (
          <>
            <Trash2 className="h-3.5 w-3.5 mr-1.5" />
            Clear Sample Data
          </>
        )}
      </Button>
    </div>
  );
}
