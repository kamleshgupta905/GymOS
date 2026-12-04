import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function StatCard({
  title,
  value,
  icon: Icon,
  trend,
  trendLabel,
  variant = "default",
  compact = false,
}: {
  title: string;
  value: string;
  icon: LucideIcon;
  trend?: number;
  trendLabel?: string;
  variant?: "default" | "success" | "warning" | "danger";
  compact?: boolean;
}) {
  const variantStyles = {
    default: "border-border bg-card",
    success:
      "border-green-600/25 bg-green-500/[0.07] dark:border-emerald-500/40 dark:bg-emerald-500/10",
    warning:
      "border-amber-600/30 bg-amber-500/[0.08] dark:border-amber-500/35 dark:bg-amber-500/10",
    danger:
      "border-red-600/25 bg-red-500/[0.07] dark:border-red-500/40 dark:bg-red-500/10",
  };

  return (
    <Card
      className={cn(
        "min-w-0 shadow-xs ring-1 ring-border transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-sm",
        variantStyles[variant],
        compact && "gap-0 py-3",
      )}
    >
      <CardContent className={compact ? "px-3" : "pt-6"}>
        <div className={cn("flex min-w-0 items-start justify-between gap-3", compact && "flex-col gap-2 sm:flex-row-reverse")}>
          <div className="min-w-0 flex-1 space-y-1">
            <p className={cn("font-medium text-muted-foreground", compact ? "text-xs" : "text-sm")}>{title}</p>
            <p className="break-words text-2xl font-bold leading-tight tracking-tight tabular-nums">
              {value}
            </p>
            {trend !== undefined && trendLabel && (
              <p
                className={`text-xs flex items-center gap-1 ${trend >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}
              >
                <span>{trend >= 0 ? "↑" : "↓"}</span>
                <span>{Math.abs(trend)}</span>
                <span className="text-muted-foreground">{trendLabel}</span>
              </p>
            )}
          </div>
          <div className={cn("shrink-0 rounded-lg bg-primary/12 dark:bg-primary/20", compact ? "order-first p-1.5 sm:order-none" : "p-3")}>
            <Icon aria-hidden="true" className={cn("text-primary", compact ? "size-4" : "size-5")} />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
