/** Display preferences only: existing permissions and subscription gates still apply. */
export const MENU_FEATURES = [
  {
    id: "members",
    label: "Members",
    path: "/dashboard/members",
    defaultOn: true,
  },
  {
    id: "payments",
    label: "Payments",
    path: "/dashboard/payments",
    defaultOn: true,
  },
  {
    id: "attendance",
    label: "Attendance & QR",
    path: "/dashboard/attendance",
    defaultOn: true,
  },
  {
    id: "bills",
    label: "Bills & receipts",
    path: "/dashboard/bills",
    defaultOn: true,
  },
  {
    id: "renewals",
    label: "Renewals",
    path: "/dashboard/renewals",
    defaultOn: true,
  },
  {
    id: "overdue",
    label: "Overdue payments",
    path: "/dashboard/overdue",
    defaultOn: true,
  },
  {
    id: "reminders",
    label: "Reminders",
    path: "/dashboard/reminders",
    defaultOn: false,
  },
  {
    id: "whatsapp",
    label: "WhatsApp",
    path: "/dashboard/communications",
    defaultOn: true,
  },
  {
    id: "leads",
    label: "Enquiries & leads",
    path: "/dashboard/leads",
    defaultOn: false,
  },
  {
    id: "analytics",
    label: "Reports & analytics",
    path: "/dashboard/analytics",
    defaultOn: false,
  },
  {
    id: "finances",
    label: "Salaries & expenses",
    path: "/dashboard/finances",
    defaultOn: false,
  },
  {
    id: "employees",
    label: "Employees",
    path: "/dashboard/employees",
    defaultOn: false,
  },
  {
    id: "trainers",
    label: "Trainers",
    path: "/dashboard/trainers",
    defaultOn: false,
  },
  {
    id: "tasks",
    label: "Staff tasks",
    path: "/dashboard/tasks",
    defaultOn: false,
  },
  {
    id: "classes",
    label: "Classes",
    path: "/dashboard/classes",
    defaultOn: false,
  },
  {
    id: "supplements",
    label: "Supplement sales",
    path: "/dashboard/supplements",
    defaultOn: false,
  },
  {
    id: "workouts",
    label: "Workouts",
    path: "/dashboard/workouts",
    defaultOn: false,
  },
  {
    id: "challenges",
    label: "Challenges",
    path: "/dashboard/challenges",
    defaultOn: false,
  },
  {
    id: "marketplace",
    label: "Extra apps",
    path: "/dashboard/marketplace",
    defaultOn: false,
  },
  {
    id: "workspace",
    label: "Agent workspace",
    path: "/dashboard/workspace",
    defaultOn: false,
  },
] as const;
export type MenuFeature = (typeof MENU_FEATURES)[number]["id"];
export type GymMenuPreferences = Record<MenuFeature, boolean>;
export const GYM_MENU_KEY = "dashboard_menu_v1";
export function defaultGymMenu(): GymMenuPreferences {
  return Object.fromEntries(
    MENU_FEATURES.map((feature) => [feature.id, feature.defaultOn]),
  ) as GymMenuPreferences;
}
export function parseGymMenu(
  value: string | null | undefined,
): GymMenuPreferences {
  const defaults = defaultGymMenu();
  try {
    const stored: unknown = JSON.parse(value ?? "null");
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      for (const feature of MENU_FEATURES) {
        const enabled = (stored as Record<string, unknown>)[feature.id];
        if (typeof enabled === "boolean") defaults[feature.id] = enabled;
      }
    }
  } catch {
    /* Invalid historical preferences use safe display defaults. */
  }
  return defaults;
}
export function menuUrlVisible(
  url: string,
  preferences: GymMenuPreferences,
): boolean {
  const pathname = url.split("?")[0];
  const feature = MENU_FEATURES.find(
    (item) => pathname === item.path || pathname.startsWith(`${item.path}/`),
  );
  return feature ? preferences[feature.id] : true;
}
