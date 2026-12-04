import { extractApiError } from "@/components/saas/WorkspaceUpgradeNotice";

describe("extractApiError", () => {
  it("returns clear free-trial subscription prompt for TRIAL_EXPIRED and HTTP 402", () => {
    const res = extractApiError(
      { success: false, code: "TRIAL_EXPIRED", error: "Raw server message" },
      "Failed to create member",
      402,
    );
    expect(res.blockedState).toBe("TRIAL_EXPIRED");
    expect(res.code).toBe("TRIAL_EXPIRED");
    expect(res.message).toMatch(/free trial has ended/i);
    expect(res.message).toMatch(/subscription/i);
  });

  it("returns clear renewal prompt for SUBSCRIPTION_EXPIRED", () => {
    const res = extractApiError(
      { success: false, code: "SUBSCRIPTION_EXPIRED", error: "Expired" },
      "Failed",
      402,
    );
    expect(res.blockedState).toBe("SUBSCRIPTION_EXPIRED");
    expect(res.message).toMatch(/subscription has expired/i);
  });

  it("handles nested ApiErrors objects cleanly without [object Object]", () => {
    const res = extractApiError(
      { error: { code: "VALIDATION_ERROR", message: "Phone already exists" } },
      "Failed to create member",
      400,
    );
    expect(res.blockedState).toBeNull();
    expect(res.message).toBe("Phone already exists");
  });

  it("extracts specific Zod issue messages from details instead of generic Validation failed", () => {
    const res = extractApiError(
      {
        success: false,
        error: "Validation failed",
        code: "VALIDATION_ERROR",
        details: [{ path: ["phone"], message: "Phone must be at least 10 digits" }],
      },
      "Failed to create member",
      400,
    );
    expect(res.message).toBe("phone: Phone must be at least 10 digits");
  });
});
