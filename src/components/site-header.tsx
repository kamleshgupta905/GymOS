"use client"

import * as React from "react"
import { useSession, signOut } from "next-auth/react"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { LogOut, Moon, Sun } from "lucide-react"
import { GlobalUndoButton } from "@/components/global-undo-button"
import { useTheme } from "@/contexts/theme-context"
import { GymSelector, type GymOption } from "@/components/gym-selector"

export function SiteHeader({
  initialGyms = [],
  initialGymId = null,
}: {
  initialGyms?: GymOption[]
  initialGymId?: string | null
}) {
  const { data: session } = useSession()
  const { theme, toggleTheme } = useTheme()

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-2 border-b border-border/80 bg-background/85 backdrop-blur-md">
      <div className="flex w-full items-center gap-2 px-4 md:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator
          orientation="vertical"
          className="mr-2 h-4"
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-base sm:text-lg font-semibold tracking-tight text-foreground">
              Welcome, {session?.user?.name || "User"}
            </h2>
            <span className="hidden sm:inline-flex items-center rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
              {session?.user?.role === "ADMIN" ? "Administrator" : "Staff"}
            </span>
          </div>
          <p className="sm:hidden text-xs text-muted-foreground">
            {session?.user?.role === "ADMIN" ? "Administrator" : "Staff Member"}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <GlobalUndoButton />
          <GymSelector initialGyms={initialGyms} initialGymId={initialGymId} />
          <Button
            variant="outline"
            size="sm"
            onClick={toggleTheme}
            className="gap-1.5"
            title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
          >
            {theme === "light" ? (
              <Moon className="h-4 w-4 text-primary" />
            ) : (
              <Sun className="h-4 w-4 text-amber-400" />
            )}
            <span className="hidden sm:inline">
              {theme === "light" ? "Dark" : "Light"}
            </span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => signOut({ callbackUrl: "/login" })}
            className="gap-1.5 hover:border-destructive/40 hover:text-destructive"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Logout</span>
          </Button>
        </div>
      </div>
    </header>
  )
}
