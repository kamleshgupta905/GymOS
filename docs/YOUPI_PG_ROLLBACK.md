# YouPI-PG Sandbox Rollback Plan

> All YouPI-PG sandbox integration changes are **additive** and strictly isolated from GymOS's existing manual UPI/UTR flow (`SaasUpiPayment`) and gym-member payments (`Payment`, `Bill`, `Membership`).

---

## 1. Immediate Runtime Kill Switch (Zero Code Change, Zero Data Loss)

1. Set environment variable `YOUPI_PG_SANDBOX_MODE="false"` (or unset `YOUPI_PG_SANDBOX_*` variables) in Vercel / `.env`.
2. Immediately all `POST /api/saas/sandbox-orders` and `POST /api/webhooks/youpi-pg` calls fail closed with HTTP `503 YOUPI_SANDBOX_DISABLED`.
3. Existing manual UPI/UTR verification (`SaasUpiPayment`), trial entitlements, and Super Admin operations continue working unchanged.

---

## 2. Database & Migration Reversibility

- Migration `20261127000100_youpi_pg_sandbox_orders` creates only two new tables (`SaasPaymentOrder`, `SaasPaymentOrderEvent`) and one enum (`SaasPaymentOrderStatus`).
- **Pre-migration backup:** Always capture a `pg_dump` snapshot before applying any migration to staging/production.
- **Schema rollback (only if no sandbox records need retention):**
  ```sql
  DROP TABLE IF EXISTS "SaasPaymentOrderEvent";
  DROP TABLE IF EXISTS "SaasPaymentOrder";
  DROP TYPE IF EXISTS "SaasPaymentOrderStatus";
  ```

---

## 3. Code Rollback

- Revert the commits introducing `src/lib/saas/youpi-pg/*`, `src/lib/saas/payment-provider.ts`, `src/lib/saas/payment-orders.ts`, `src/domains/platform/saas/sandbox-handlers.ts`, `src/domains/platform/saas/youpi-webhook-handler.ts`, `src/domains/platform/super-admin/sandbox-handlers.ts`, the new `/api/*/sandbox-orders` + `/api/webhooks/youpi-pg` routes, and the two additive UI components (`YoupiSandboxOrderCard.tsx`, `SuperAdminSandboxOrdersTab.tsx`).
- Existing `SaasPlan`, `SaasSubscription`, `SaasUpiPayment`, `Account`, and all gym-member models remain intact.
