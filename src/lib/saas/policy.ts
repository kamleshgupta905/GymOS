/**
 * GymOS Phase D4: Central SaaS Operation Classification & Access Policy.
 *
 * Classifies every API/Server-Action operation into one of 7 explicit policy categories
 * and evaluates access solely against authoritative server-side entitlement state.
 */

export type SaasOperationCategory =
  | "AUTHENTICATION"
  | "BILLING"
  | "PAYMENT_SUBMISSION"
  | "SUPPORT"
  | "READ_ONLY"
  | "GYM_OPERATIONAL_WRITE"
  | "SUPER_ADMIN_FINANCIAL_ACTION";

export type SaasEntitlementState =
  | "ACTIVE_SUBSCRIPTION"
  | "ACTIVE_TRIAL"
  | "TRIAL_EXPIRED"
  | "SUBSCRIPTION_EXPIRED"
  | "SUSPENDED"
  | "DEMO_READ_ONLY"
  | "LEGACY_ACTIVE_UNMANAGED";

export type EntitlementPolicyDecision = {
  allowed: boolean;
  statusCode: number;
  code:
    | "ALLOWED"
    | "TRIAL_EXPIRED"
    | "SUBSCRIPTION_EXPIRED"
    | "ACCOUNT_SUSPENDED"
    | "DEMO_READ_ONLY"
    | "SUPER_ADMIN_REQUIRED"
    | "CLOCK_UNAVAILABLE"
    | "WORKSPACE_REQUIRED";
  message: string;
};

const ALL_STATES: ReadonlySet<SaasEntitlementState> = new Set([
  "ACTIVE_SUBSCRIPTION",
  "ACTIVE_TRIAL",
  "TRIAL_EXPIRED",
  "SUBSCRIPTION_EXPIRED",
  "SUSPENDED",
  "DEMO_READ_ONLY",
  "LEGACY_ACTIVE_UNMANAGED",
]);

const NON_SUSPENDED_STATES: ReadonlySet<SaasEntitlementState> = new Set([
  "ACTIVE_SUBSCRIPTION",
  "ACTIVE_TRIAL",
  "TRIAL_EXPIRED",
  "SUBSCRIPTION_EXPIRED",
  "LEGACY_ACTIVE_UNMANAGED",
]);

const ACTIVE_OPERATIONAL_STATES: ReadonlySet<SaasEntitlementState> = new Set([
  "ACTIVE_SUBSCRIPTION",
  "ACTIVE_TRIAL",
  "LEGACY_ACTIVE_UNMANAGED",
]);

export const SAAS_OPERATION_POLICY: Record<
  SaasOperationCategory,
  ReadonlySet<SaasEntitlementState>
> = {
  AUTHENTICATION: ALL_STATES,
  READ_ONLY: ALL_STATES,
  SUPPORT: ALL_STATES,
  SUPER_ADMIN_FINANCIAL_ACTION: ALL_STATES,
  BILLING: NON_SUSPENDED_STATES,
  PAYMENT_SUBMISSION: NON_SUSPENDED_STATES,
  GYM_OPERATIONAL_WRITE: ACTIVE_OPERATIONAL_STATES,
};

export function evaluateOperationPolicy(
  category: SaasOperationCategory,
  state: SaasEntitlementState,
  opts?: { isSuperAdmin?: boolean },
): EntitlementPolicyDecision {
  if (category === "SUPER_ADMIN_FINANCIAL_ACTION" && !opts?.isSuperAdmin) {
    return {
      allowed: false,
      statusCode: 403,
      code: "SUPER_ADMIN_REQUIRED",
      message: "Super Admin authorization is required for platform financial actions",
    };
  }

  if (opts?.isSuperAdmin && state !== "DEMO_READ_ONLY") {
    return {
      allowed: true,
      statusCode: 200,
      code: "ALLOWED",
      message: "Permitted",
    };
  }

  const allowedStates = SAAS_OPERATION_POLICY[category];
  if (allowedStates.has(state)) {
    return {
      allowed: true,
      statusCode: 200,
      code: "ALLOWED",
      message: "Permitted",
    };
  }

  if (state === "SUSPENDED") {
    return {
      allowed: false,
      statusCode: 403,
      code: "ACCOUNT_SUSPENDED",
      message:
        "This workspace is suspended. Operational changes and billing actions are disabled; contact support.",
    };
  }

  if (state === "DEMO_READ_ONLY") {
    return {
      allowed: false,
      statusCode: 403,
      code: "DEMO_READ_ONLY",
      message: "Demo workspaces are strictly read-only.",
    };
  }

  if (state === "SUBSCRIPTION_EXPIRED") {
    return {
      allowed: false,
      statusCode: 402,
      code: "SUBSCRIPTION_EXPIRED",
      message:
        "Your GymOS subscription has expired. Existing data stays readable; renew your subscription via Billing to resume workspace changes.",
    };
  }

  return {
    allowed: false,
    statusCode: 402,
    code: "TRIAL_EXPIRED",
    message:
      "Your 48-hour free trial has expired. Existing gym data remains safe and readable; submit UPI payment in Billing to restore full access.",
  };
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Maps an API pathname + HTTP method deterministically to a D4 operation category.
 * Used for both runtime guard defaults and static route-audit verification.
 */
export function classifyApiRouteCategory(
  pathname: string,
  method: string,
): SaasOperationCategory {
  const upperMethod = method.toUpperCase();

  if (
    pathname.startsWith("/api/auth") ||
    pathname.startsWith("/api/oauth") ||
    pathname.startsWith("/api/member/otp")
  ) {
    return "AUTHENTICATION";
  }

  if (pathname.startsWith("/api/platform")) {
    return "SUPER_ADMIN_FINANCIAL_ACTION";
  }

  if (pathname.startsWith("/api/saas/support")) {
    return "SUPPORT";
  }

  if (
    pathname.startsWith("/api/saas/payments/submit") ||
    pathname.startsWith("/api/saas/payments/proof") ||
    pathname === "/api/saas/payments"
  ) {
    return READ_METHODS.has(upperMethod) ? "BILLING" : "PAYMENT_SUBMISSION";
  }

  if (pathname.startsWith("/api/saas")) {
    return "BILLING";
  }

  if (READ_METHODS.has(upperMethod)) {
    return "READ_ONLY";
  }

  if (
    pathname === "/api/notifications/inbox" ||
    pathname === "/api/health"
  ) {
    return "SUPPORT";
  }

  return "GYM_OPERATIONAL_WRITE";
}
