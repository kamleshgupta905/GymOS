import { cn } from "@/lib/utils";

type BrandMarkProps = {
  /** Rendered size in pixels (square). */
  size?: number;
  className?: string;
  /** Solid white tile instead of the emerald gradient. */
  tone?: "brand" | "inverse";
};

/**
 * GymOS mark: a geometric "G" cut from a weighted ring, on an emerald tile.
 * Pure SVG + CSS gradient, so it stays sharp from 16px favicons to hero sizes.
 */
export function BrandMark({ size = 36, className, tone = "brand" }: BrandMarkProps) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden shadow-sm",
        tone === "brand"
          ? "bg-gradient-to-br from-emerald-300 via-emerald-500 to-teal-700 text-[#04120c] shadow-emerald-900/20"
          : "bg-white text-emerald-700 shadow-black/10",
        className,
      )}
    >
      {/* top glass highlight */}
      <span className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/35 to-transparent" />
      <svg
        viewBox="0 0 48 48"
        fill="none"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ width: size * 0.66, height: size * 0.66 }}
        className="relative"
      >
        <path d="M34.6 16.9A14 14 0 1 0 38 24H27.5" />
      </svg>
    </span>
  );
}
