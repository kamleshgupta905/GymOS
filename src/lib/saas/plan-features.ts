import type { CommercialPlanDTO } from "./subscriptions";

const TIER_DEFAULT_FEATURES: Record<"starter" | "growth" | "pro", string[]> = {
  starter: [
    "Member profiles, plans & expiry tracking",
    "QR check-in & daily attendance logs",
    "Digital bills & GST/non-GST PDF receipts",
    "Member UPI payment links & reminders",
    "WhatsApp linked-device messaging & templates",
    "In-app & Android push notifications",
  ],
  growth: [
    "Everything in Starter included",
    "Leads pipeline, follow-ups & trial passes",
    "Overdue payment detection & auto-reminders",
    "Trainer assignments & commission tracking",
    "Workout plans, diets & supplement POS billing",
    "Cashflow analytics & staff role permissions",
  ],
  pro: [
    "Everything in Growth included",
    "Multi-branch control (up to 5 locations)",
    "Cross-branch revenue & trainer leaderboards",
    "Member portal, classes & community challenges",
    "Full workspace audit logs & data export",
    "Priority WhatsApp & platform ticket support",
  ],
};

function inferPlanTier(plan: Pick<CommercialPlanDTO, "slug" | "maxLocations" | "maxMembers">): "starter" | "growth" | "pro" {
  const slug = plan.slug.toLowerCase();
  if (slug.startsWith("pro") || (plan.maxLocations !== null && plan.maxLocations > 1) || plan.maxMembers === null) {
    return "pro";
  }
  if (slug.startsWith("growth") || (plan.maxMembers !== null && plan.maxMembers >= 300)) {
    return "growth";
  }
  return "starter";
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const LEGACY_SEED_FEATURES = new Set([
  "members plans",
  "qr attendance",
  "bills receipts",
  "in app android push",
  "whatsapp qr connection",
  "everything in starter",
  "trainer commissions",
  "workouts diets",
  "analytics",
  "multi branch",
  "unlimited members",
  "priority support",
  "full audit logs",
]);

/**
 * Returns rich, deduplicated feature bullets for commercial plan cards by combining
 * canonical tier capabilities with any truly custom feature entries saved on the plan.
 */
export function resolveCommercialPlanFeatures(
  plan: Pick<CommercialPlanDTO, "slug" | "maxLocations" | "maxMembers" | "features">,
): string[] {
  const tier = inferPlanTier(plan);
  const base = [...TIER_DEFAULT_FEATURES[tier]];
  const seen = new Set(base.map(normalizeToken));

  const customExtras = (Array.isArray(plan.features) ? plan.features : [])
    .map((f) => String(f).trim())
    .filter(Boolean)
    .filter((item) => {
      const norm = normalizeToken(item);
      if (!norm || seen.has(norm) || LEGACY_SEED_FEATURES.has(norm)) return false;
      const alreadyCovered = base.some((existing) => {
        const ex = normalizeToken(existing);
        return ex.includes(norm) || norm.includes(ex);
      });
      if (alreadyCovered) return false;
      seen.add(norm);
      return true;
    });

  return [...base, ...customExtras];
}

export function formatWorkspaceEntitlementLabel(state: string, isSuperAdmin: boolean): string {
  if (isSuperAdmin) return "Super Admin Access";
  switch (state) {
    case "ACTIVE_TRIAL":
      return "Active Trial";
    case "TRIAL_EXPIRED":
      return "Trial Expired";
    case "ACTIVE_PAID":
      return "Active Plan";
    case "SUBSCRIPTION_EXPIRED":
      return "Plan Expired";
    case "PENDING_VERIFICATION":
      return "Verification Pending";
    case "SUSPENDED":
      return "Suspended";
    default:
      return state
        .toLowerCase()
        .split("_")
        .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
        .join(" ");
  }
}
