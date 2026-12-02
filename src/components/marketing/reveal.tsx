import { cn } from "@/lib/utils";
export function Reveal({
  children,
  className,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  return <div className={cn(className)}>{children}</div>;
}
