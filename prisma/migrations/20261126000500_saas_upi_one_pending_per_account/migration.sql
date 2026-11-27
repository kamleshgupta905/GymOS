-- GymOS: Enforce at most one PENDING SaaS UPI payment per accountId under concurrent requests.
-- Once a payment transitions to VERIFIED or REJECTED, new submissions (renewals/retries) are permitted.

CREATE UNIQUE INDEX IF NOT EXISTS "SaasUpiPayment_one_pending_per_account_idx"
  ON "SaasUpiPayment"("accountId")
  WHERE "status" = 'PENDING';
