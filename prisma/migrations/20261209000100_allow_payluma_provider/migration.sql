-- Allow PAYLUMA alongside YOUPI_PG in SaasPaymentOrder and permit automated live webhook
-- verification (isSandbox = false) to transition an order directly to VERIFIED with verifiedAt.
ALTER TABLE "SaasPaymentOrder"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrder_provider_allowed",
  ADD CONSTRAINT "SaasPaymentOrder_provider_allowed" CHECK ("provider" IN ('YOUPI_PG', 'PAYLUMA')),
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrder_verified_requires_reconciled_and_actor",
  ADD CONSTRAINT "SaasPaymentOrder_verified_requires_reconciled_and_actor" CHECK (
    "status" <> 'VERIFIED'
    OR (
      "verifiedAt" IS NOT NULL
      AND (
        "isSandbox" = false
        OR (
          "reconciledAt" IS NOT NULL
          AND "reconciledByUserId" IS NOT NULL
          AND "verifiedByUserId" IS NOT NULL
        )
      )
    )
  );
