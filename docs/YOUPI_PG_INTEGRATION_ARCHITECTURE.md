# GymOS ↔ YouPI-PG Integration Architecture (Phase 2 Design — Sandbox Only)

> **Status:** Sandbox Integration Architecture Proposal (`YOUPI_PG_SANDBOX_MODE=true` only).
> **Important Notice:** YouPI-PG is an experimental research project (`youpi-pg/YouPI-PG` commit `405327c27d78ae9d0dccdb1e2d2426cefc359477`). It is **not** bank-approved, NPCI-certified, audited, or production-ready. This architecture prohibits live payment collection, real UPI VPA/QR exposure, bank-connected observers, and automatic subscription activation.

---

## 1. Licensing & Clean-Room Boundary

- `youpi-pg/YouPI-PG` declares `"license": "Commercial"` and `"private": true` in its root `package.json`, with no `LICENSE` file in the repository.
- **Boundary rule:** Zero source files from `youpi-pg/YouPI-PG` are copied, vendored, or redistributed inside GymOS (`Apache-2.0`).
- GymOS implements its own clean-room TypeScript adapter (`src/lib/saas/youpi-pg/provider.ts`) against the documented YouPI-PG HTTP REST and HMAC-SHA256 webhook protocol.

---

## 2. System of Record Ownership

**GymOS PostgreSQL** remains the sole authoritative system of record for:
1. `Account` & multi-tenant workspace ownership (`AccountMembership`)
2. `Gym` & branch entitlements (`evaluateAccountEntitlement`, `enforceAccountOperation`)
3. `SaasPlan` commercial catalog, INR pricing (`priceInr`), and billing cycle duration (`billingCycleDays`)
4. `SaasPaymentOrder` (internal order ID, tenant `accountId`, expected amount in INR & paise, currency `INR`, opaque receiving-account reference, idempotency key, provider session ID, UTR/reference, event & reconciliation timestamps, audit actor & reason)
5. `SaasPaymentOrderEvent` (append-only webhook delivery deduplication via `deliveryId` and state-transition audit log)
6. `SaasSubscription` activation and expiry (`AuditLog` + Super Admin RBAC)

GymOS **never** trusts browser-supplied `accountId`, `planId`, `amount`, `status`, or `utrReference`, and **never** trusts a webhook alone as proof of bank settlement.

---

## 3. Provider-Neutral Adapter Boundary

- Interface: `SaasPaymentProviderAdapter` (`src/lib/saas/payment-provider.ts`)
- Selected sandbox provider: `YoupiPgSandboxProvider` (`src/lib/saas/youpi-pg/provider.ts`)
- Supported sandbox modes:
  1. `sandbox-http` (when `YOUPI_PG_SANDBOX_BASE_URL` points to an explicitly allowed sandbox YouPI-PG API over HTTPS or non-production localhost): creates `MANUAL_UPI` sessions (`POST /api/v1/payments`) with `Idempotency-Key`, strict Zod response validation, and amount/currency verification, avoiding observer-health blocks (`503 OBSERVERS_UNHEALTHY`).
  2. `sandbox-stub` (when `YOUPI_PG_SANDBOX_BASE_URL` is omitted in sandbox preview/tests): creates deterministic sandbox order sessions with zero external daemon, zero real VPA/QR, and zero money movement.
- Fail-closed startup/runtime guard: `YOUPI_PG_SANDBOX_MODE === "true"` is mandatory. Any missing config, placeholder secret, weak secret (`< 32` chars), shared `apiKey === webhookSecret`, or attempt to run live mode fails closed.

---

## 4. Payment Order State Machine

```text
CREATED ──▶ PENDING ──▶ OBSERVED_SUCCESS ──▶ RECONCILIATION_REQUIRED ──▶ RECONCILED ──▶ VERIFIED
   │           │               │                       │                    │
   ├─▶ FAILED  ├─▶ FAILED      ├─▶ REJECTED            ├─▶ REJECTED         └─▶ REJECTED
   ├─▶ EXPIRED ├─▶ EXPIRED     └─▶ RECONCILED*         └─▶ RECONCILED*
   └─▶ CANCELLED └─▶ CANCELLED
```

\* Only an **active Super Admin** (`isSuperAdmin === true && isActive === true`) who is **not** the `createdByUserId` submitter can transition `OBSERVED_SUCCESS` or `RECONCILIATION_REQUIRED` → `RECONCILED` with an explicit UTR/bank reference and independent bank-statement reconciliation reason.

### Settlement & Activation Invariants

1. `OBSERVED_SUCCESS` sets `settlementState = "OBSERVED_NOT_SETTLED"`. It **never** reconciles an order and **never** activates a `SaasSubscription`.
2. Even a validly signed `RECONCILED` or `SUCCESS` webhook from YouPI-PG is treated by GymOS as an external claim and moves an open order to `RECONCILIATION_REQUIRED` (`settlementState = "RECONCIATION_REQUIRED"`), **not** `RECONCILED`.
3. `Account` and `SaasSubscription` remain untouched during sandbox testing (`isSandbox = true` orders are explicitly blocked from live commercial fulfillment).
4. Existing GymOS manual UPI/UTR (`SaasUpiPayment`) and gym-member payments (`Payment`, `Bill`, `Membership`) remain 100% intact and untouched.

---

## 5. Concurrency, Idempotency & Webhook Security

- **PostgreSQL Locking & Constraints:**
  - `pg_advisory_xact_lock(hashtext('saas_order:' || accountId))` serializes concurrent order creation per account.
  - Partial unique index `SaasPaymentOrder_one_open_per_account_idx` enforces at most one open order (`CREATED`, `PENDING`, `OBSERVED_SUCCESS`, `RECONCILIATION_REQUIRED`) per `accountId`.
  - Unique `idempotencyKey`, partial unique `(provider, providerSessionId)`, and partial unique `utrReference` (for `RECONCILED` / `VERIFIED`) prevent duplicate order/UTR reuse.
  - PostgreSQL `CHECK` constraints enforce positive INR/paise amounts, `currency = 'INR'`, mandatory reconciler actor/timestamp for `RECONCILED`, mandatory verifier + reconciler for `VERIFIED`, and mandatory non-empty reason for `REJECTED`.
- **Webhook Verification (`POST /api/webhooks/youpi-pg`):**
  - Bounded request size (`<= 64 KB`), durable PostgreSQL rate limiting (`strict`), raw request bytes read via `request.text()` **before** JSON parsing.
  - Constant-time HMAC-SHA256 verification for `X-Gateway-Signature` and `X-Gateway-Signature-V2` (`"${timestamp}.${rawBody}"`).
  - Timestamp freshness validation against replay tolerance window (`<= 2h` to support documented retry backoff, paired with strict per-delivery deduplication on `X-Gateway-Delivery-Id` unique index `SaasPaymentOrderEvent_deliveryId_key`).
  - Strict Zod payload validation + database binding (`orderId`, `providerSessionId`, `expectedAmountPaise`, `currency`).
- **Retry & Expiry Rules:**
  - Sandbox orders expire after 15 minutes (`expiresAt`). Expired open orders transition to `EXPIRED`, allowing the owner to create a clean new order attempt.
  - Terminal orders (`VERIFIED`, `FAILED`, `EXPIRED`, `CANCELLED`, `REJECTED`) cannot be re-opened by late or replayed webhooks.
