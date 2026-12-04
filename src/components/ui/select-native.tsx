import * as React from "react"

import { cn } from "@/lib/utils"

function SelectNative({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="select-native"
      className={cn(
        "border-border bg-background text-foreground [&_option]:bg-card [&_option]:text-foreground flex min-h-10 w-full min-w-0 cursor-pointer appearance-auto rounded-lg border px-3.5 py-2 text-base leading-normal shadow-xs transition-[color,box-shadow,border-color] outline-none md:text-sm",
        "focus-visible:border-primary focus-visible:ring-primary/25 focus-visible:ring-[3px]",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

export { SelectNative }
