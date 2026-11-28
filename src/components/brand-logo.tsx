import { BrandMark } from "@/components/brand-mark";
import { cn } from "@/lib/utils";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  className?: string;
}

const pixels = { sm: 32, md: 40, lg: 48 } as const;

export function BrandLogo({ size = "md", className }: BrandLogoProps) {
  return <BrandMark size={pixels[size]} className={cn("rounded-xl", className)} />;
}
