"use client"

import * as React from "react"
import {
  LayoutDashboard,
  Users,
  CreditCard,
  Bell,
  Calendar,
  Settings,
  UserPlus,
  DollarSign,
  FileText,
  Dumbbell,
  Trophy,
  ClipboardCheck,
  BarChart3,
  AlertCircle,
  Store,
  CalendarDays,
  MessageSquare,
  Target,
  Pill,
  Bot,
  ListTodo,
  History,
  Megaphone,
  ShieldCheck,
  ReceiptText,
} from "lucide-react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { usePathname } from "next/navigation"

import { APP_NAME, APP_TAGLINE } from "@/lib/site-config"
import { BrandMark } from "@/components/brand-mark"
import { useGymMenu } from "@/components/dashboard/gym-menu-provider"
import { menuUrlVisible } from "@/lib/gym-menu"
import { NavMain } from "@/components/nav-main"
import { NavUser } from "@/components/nav-user"
import { useSidebarCounts } from "@/hooks/use-sidebar-counts"
import { useAssumeEmployeeView } from "@/hooks/use-assume-employee-view"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar"

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { data: session } = useSession()
  const isAdmin = session?.user?.role === "ADMIN"
  const isSuperAdmin = Boolean(session?.user?.isSuperAdmin)
  const assumeEmployee = useAssumeEmployeeView()
  const staffView = assumeEmployee && isAdmin
  const counts = useSidebarCounts()
  const { preferences } = useGymMenu()

  const navGroups = [
    ...(staffView
      ? [
          {
            label: "Staff",
            items: [
              { title: "Members", url: "/dashboard/members", icon: Users },
              { title: "Payments", url: "/dashboard/payments", icon: CreditCard },
              { title: "Attendance", url: "/dashboard/attendance", icon: ClipboardCheck },
            ],
          },
        ]
      : [
    {
      label: "Overview",
      items: [
        {
          title: "Dashboard",
          url: "/dashboard",
          icon: LayoutDashboard,
        },
        {
          title: "Agent workspace",
          url: "/dashboard/workspace",
          icon: Bot,
        },
        {
          title: "Analytics",
          url: "/dashboard/analytics",
          icon: BarChart3,
        },
      ],
    },
    {
      label: "Management",
      items: [
        {
          title: "Members",
          url: "/dashboard/members",
          icon: Users,
          badge: counts.members.count,
          badge2: counts.members.activeMembers,
          badgeColor: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
        },
        {
          title: "WhatsApp",
          url: "/dashboard/communications",
          icon: MessageSquare,
        },
        {
          title: "Leads",
          url: "/dashboard/leads",
          icon: Target,
        },
        {
          title: "Payments",
          url: "/dashboard/payments",
          icon: CreditCard,
          badge: counts.payments.count,
          badge2: counts.payments.totalAmount > 0 ? `₹${Math.round(counts.payments.totalAmount / 1000)}k` : undefined,
          badgeColor: "bg-green-500/10 text-green-700 dark:text-green-400",
        },
        {
          title: "Bills & Receipts",
          url: "/dashboard/bills",
          icon: FileText,
        },
        {
          title: "Supplements (GST)",
          url: "/dashboard/supplements",
          icon: Pill,
        },
        {
          title: "Salaries & Expenses",
          url: "/dashboard/finances",
          icon: DollarSign,
        },
        {
          title: "Renewals",
          url: "/dashboard/renewals",
          icon: Calendar,
          badge: counts.renewals,
          badgeColor: "bg-orange-500/10 text-orange-700 dark:text-orange-400",
        },
        {
          title: "Overdue Tracking",
          url: "/dashboard/overdue",
          icon: AlertCircle,
          badge: counts.overdue,
          badgeColor: "bg-red-500/10 text-red-700 dark:text-red-400",
        },
        {
          title: "Reminders",
          url: "/dashboard/reminders",
          icon: Bell,
        },
        {
          title: "Classes",
          url: "/dashboard/classes",
          icon: CalendarDays,
        },
        {
          title: "Marketplace",
          url: "/dashboard/marketplace",
          icon: Store,
        },
      ],
    },
    {
      label: "Fitness",
      items: [
        {
          title: "Attendance",
          url: "/dashboard/attendance",
          icon: ClipboardCheck,
        },
        {
          title: "Workouts",
          url: "/dashboard/workouts",
          icon: Dumbbell,
        },
        {
          title: "Challenges",
          url: "/dashboard/challenges",
          icon: Trophy,
        },
      ],
    },
    ...(isAdmin && !staffView ? [{
      label: "Admin",
      items: [
        {
          title: "Tasks",
          url: "/dashboard/tasks",
          icon: ListTodo,
          badge: counts.adminTasks,
          badgeColor: "bg-violet-500/10 text-violet-700 dark:text-violet-400",
        },
        {
          title: "Employees",
          url: "/dashboard/employees",
          icon: UserPlus,
        },
        {
          title: "Trainers",
          url: "/dashboard/trainers",
          icon: Dumbbell,
        },
      ],
    }] : []),
    ...(isAdmin && !staffView
      ? [
          {
            label: "Settings",
            items: [
              {
                title: "Settings",
                url: "/dashboard/settings",
                icon: Settings,
                items: [
                  { title: "Team & access", url: "/dashboard/settings?tab=users" },
                  { title: "Notifications", url: "/dashboard/settings?tab=notifications" },
                  { title: "Menu options", url: "/dashboard/settings?tab=features" },
                  { title: "Staff branch access", url: "/dashboard/staff-access" },
                  { title: "Session", url: "/dashboard/settings?tab=session" },
                  { title: "Plans & pricing", url: "/dashboard/settings?tab=plans" },
                  { title: "Action logs", url: "/dashboard/settings?tab=logs" },
                ],
              },
              {
                title: "My Subscription",
                url: "/dashboard/billing",
                icon: ReceiptText,
              },
            ],
          },
        ]
      : []),
    ...(isSuperAdmin
      ? [
          {
            label: "Platform",
            items: [
              {
                title: "Super Admin",
                url: "/super-admin",
                icon: ShieldCheck,
              },
            ],
          },
        ]
      : []),
    ]),
  ]

  const user = {
    name: session?.user?.name || "User",
    email: (session?.user as any)?.contactNumber || "",
    avatar: "",
  }

  return (
    <Sidebar {...props} className="border-r border-sidebar-border">
      <SidebarHeader className="border-b border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/dashboard">
                <BrandMark size={32} />
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">{APP_NAME}</span>
                  <span className="truncate text-xs text-muted-foreground">{APP_TAGLINE}</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {navGroups.map(group => ({ ...group, items: group.items.filter(item => menuUrlVisible(item.url, preferences)) }))
          .filter(group => group.items.length > 0).map((group, idx) => (
          <React.Fragment key={group.label}>
            {idx > 0 && <SidebarSeparator className="my-2" />}
            <NavMain label={group.label} items={group.items} />
          </React.Fragment>
        ))}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border space-y-2">
        <NavUser user={user} />
      </SidebarFooter>
    </Sidebar>
  )
}
