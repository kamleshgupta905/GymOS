import Image from "next/image";
import { cn } from "@/lib/utils";

type BrandMarkProps = {
  /** Rendered size in pixels (square). */
  size?: number;
  className?: string;
  /** White tile (default) or a transparent mark for surfaces that are already white. */
  tone?: "brand" | "inverse";
};

/**
 * GymOS mark: the bronze-on-white athlete emblem inside the blue crescent.
 * Rendered on a white tile so the artwork keeps its contrast in both themes.
 */
export function BrandMark({ size = 36, className, tone = "brand" }: BrandMarkProps) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden",
        tone === "brand" ? "bg-white shadow-sm ring-1 ring-black/[0.06] dark:ring-white/10" : "bg-white",
        className,
      )}
    >
      <Image
        src="/brand/gymos-mark.png"
        alt=""
        width={512}
        height={512}
        sizes={`${size}px`}
        className="h-full w-full scale-[1.08] object-contain"
      />
    </span>
  );
}
