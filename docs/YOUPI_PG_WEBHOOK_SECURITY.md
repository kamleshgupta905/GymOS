# YouPI-PG Webhook Security Specification (GymOS)

**Endpoint:** `POST /api/webhooks/youpi-pg` (`src/domains/platform/saas/youpi-webhook-handler.ts`)

---

## 1. Cryptographic Verification & Anti-Replay Controls

1. **Bounded Request Size:** Rejects `Content-Length > 65536` and raw bodies exceeding `64 KB` (`413 WEBHOOK_PAYLOAD_TOO_LARGE`).
2. **Durable Rate Limiting:** Applied via `withDurableRateLimit(request, "strict")` (`RateLimitBucket` in PostgreSQL).
3. **Versioned Raw-Body HMAC-SHA256 Verification (V2 Required):**
   - Reads unparsed raw text (`await request.text()`) **before** JSON parsing.
   - **Requires `X-Gateway-Signature-V2: sha256=<64-hex>`** (`HMAC-SHA256(secret, "<timestamp>.<rawBody>")`) verified via `crypto.timingSafeEqual`. Unversioned V1-only webhooks are rejected (`401 V2_SIGNATURE_REQUIRED`).
   - If `X-Gateway-Signature` (V1) is also present, verifies it against raw bytes as well.
   - Requires explicit `currency: "INR"` and recognized `method` (no silent schema defaults), binds optional `merchantId`, and cross-checks `amount` string against `amountPaise` in exact integer paise.
4. **Timestamp Freshness:**
   - Requires numeric `X-Gateway-Timestamp` matching `payload.timestamp` when present.
   - Rejects events older than `YOUPI_PG_WEBHOOK_MAX_SKEW_MS` (default `7200000` ms / 2h to cover YouPI-PG's 1h retry schedule) or `> 5` minutes in the future (`401 STALE_WEBHOOK_TIMESTAMP`).
5. **Delivery Deduplication:**
   - Requires `X-Gateway-Delivery-Id` (matching `payload.deliveryId` when present).
   - Persists `deliveryId` with a database `UNIQUE` constraint (`SaasPaymentOrderEvent_deliveryId_key`). Duplicate deliveries return `{ accepted: true, duplicate: true }` idempotently inside `$transaction`.

---

## 2. Database Binding & Fail-Closed Rules

- **Server-Side Binding:** Looks up `SaasPaymentOrder` by `payload.orderId`, verifies `providerSessionId` (if already recorded), `expectedAmountPaise === payload.amountPaise`, and `currency === "INR"`. Never trusts `accountId` or `amount` from webhook JSON.
- **Fail Closed:** Missing config (`503`), invalid HMAC/timestamp (`401`), schema/binding error (`400`/`404`/`409`), or database outage (`500`) never return HTTP `200`.

---

## 3. Settlement Authority Boundary

- `OBSERVED_SUCCESS` transitions `CREATED` / `PENDING` → `OBSERVED_SUCCESS` (`settlementState = "OBSERVED_NOT_SETTLED"`).
- `MANUAL_REVIEW`, `RECONCILED` webhook claims, or non-standard `SUCCESS` events transition open orders → `RECONCILIATION_REQUIRED`.
- **Webhooks never mark `SaasPaymentOrder.status = "RECONCILED"` or `"VERIFIED"` and never activate a `SaasSubscription`.**
