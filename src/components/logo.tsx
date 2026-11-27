import { Dumbbell } from "lucide-react";
import { cn } from "@/lib/utils";

interface LogoProps {
  size?: "sm" | "md" | "lg";
  className?: string;
}

const boxClasses = {
  sm: "h-6 w-6 rounded-md",
  md: "h-8 w-8 rounded-lg",
  lg: "h-9 w-9 rounded-lg",
};

const iconClasses = {
  sm: "h-3.5 w-3.5",
  md: "h-4 w-4",
  lg: "h-4 w-4",
};

export function Logo({ size = "md", className }: LogoProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center bg-primary/15 border border-primary/30 text-primary shrink-0",
        boxClasses[size],
        className,
      )}
    >
      <Dumbbell className={iconClasses[size]} aria-hidden="true" />
    </span>
  );
}
