import { BrandMark } from "@/components/brand-mark";
import { cn } from "@/lib/utils";

interface LogoProps {
  size?: "sm" | "md" | "lg";
  className?: string;
}

const pixels = { sm: 22, md: 30, lg: 36 } as const;

export function Logo({ size = "md", className }: LogoProps) {
  return <BrandMark size={pixels[size]} className={cn("rounded-lg", className)} />;
}
