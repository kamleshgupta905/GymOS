# YouPI-PG Sandbox Test Report

> **Important Honesty Note:** Local Windows environment lacks PostgreSQL 16 (`psql` and `docker` are not installed). All mocked Jest tests, Next.js App Router route-handler tests, TypeScript checks (`tsconfig.json` and `tsconfig.scripts.json`), ESLint, security/API/OpenAPI audits, and the Next.js production build **passed locally**. Live PostgreSQL 16 runtime validation (`prisma migrate deploy`, `db:validate:phase2`, `phase3`, `phase4-d1`, `phase4-d3`, `phase4-d4-d9`, `scripts/validate-youpi-pg-sandbox-pg.ts`, and `payment-workflows-integration`) is **pending GitHub Actions PostgreSQL 16 CI** and is **not** claimed as locally passed.

---

## 1. Local Automated Checks Passed

| Command | Result | Exact Scope & Counts |
|---|---|---|
| `npx prisma validate` | **PASS** | Validated `prisma/schema.prisma` including `SaasPaymentOrder` & `SaasPaymentOrderEvent`. |
| `npx prisma generate` | **PASS** | Generated Prisma Client `v6.19.2`. |
| `npm run typecheck` | **PASS** | `tsc --noEmit -p tsconfig.json` — 0 errors. |
| `npm run typecheck:scripts` | **PASS** | `tsc --noEmit -p tsconfig.scripts.json` — 0 errors (includes `scripts/validate-phase4-d4-d9-pg.ts` and `scripts/validate-youpi-pg-sandbox-pg.ts`). |
| `npm run lint` | **PASS** | `eslint .` — 0 errors, 11 pre-existing warnings in unrelated dashboard files. |
| `npm run audit:mutating-zod` | **PASS** | All mutating routes use Zod or domain handlers (`z.any()` absent). |
| `npm run audit:tenant-scope:p0` | **PASS** | 0 P0 regressions. |
| `npm run audit:d4-write-gates` | **PASS** | All mutating routes and server actions covered. |
| `npm run audit:api-routes:check` | **PASS** | `docs/API_ROUTE_AUDIT.md` up to date (195 routes). |
| `npm run audit:grandfather-shrink` | **PASS** | No grandfathered route regression (65 routes, baseline 71). |
| `npm run audit:route-line-limit` | **PASS** | All new routes thin (`<= 80` lines). |
| `npm run openapi:check` | **PASS** | `openapi/openapi.json` up to date (217 paths). |
| `npm run test:ci` | **PASS** | **45 / 45 suites, 342 / 342 tests passed** (includes hardened `youpi-pg-sandbox.test.ts`: **8 / 8 tests**, plus `phase-d4-entitlements`, `phase-d5-d6-billing-upi`, `phase-d7-super-admin`, `phase-d8-d9-lifecycle`, `saas-upi-verification-auth`). |
| `npm run build` | **PASS** | Next.js `16.1.6` (Turbopack) production build succeeded cleanly (`203/203` static pages + dynamic routes). |

---

## 2. Hardened YouPI-PG Sandbox Regression & Security Tests (`src/lib/saas/__tests__/youpi-pg-sandbox.test.ts`)

1. **M-1 URL/IP Validation:** Rejects non-HTTPS, `localhost`, RFC1918 (`10.0.0.5`), link-local/metadata (`169.254.169.254`), IPv6 private/ULA/`::ffff:` mapped IPs, and un-allowlisted hosts (`YOUPI_PG_ALLOWED_SANDBOX_HOSTS`).
2. **M-1 DNS Rebinding, Redirect Blocking & `checkoutUrl` Origin Check:** Rejects DNS-resolved private/loopback/metadata IPs **before** invoking outbound transport or sending secrets; rejects 3xx redirects (`PROVIDER_REDIRECT_BLOCKED`) and un-allowlisted `checkoutUrl` origins.
3. **H-1 & M-2 Webhook Replay & Schema Hardening:** Rejects captured V1-only replay attacks (`V2_SIGNATURE_REQUIRED`), forged headers, forged V2 signatures, stale/future timestamps, missing explicit `currency`/`method`, and paise/rupees mismatches; verifies exact duplicate `X-Gateway-Delivery-Id` idempotency.
4. **H-3 Session Binding Race Protection:** Rejects webhooks arriving on `CREATED` / `providerSessionId = null` (`409 PROVIDER_SESSION_NOT_BOUND`) without ever adopting an untrusted webhook `paymentId`.
5. **H-2 Concurrency Serialization & M-4 UTR Mismatch Handling:** Serializes concurrent Super Admin reconciliations and `VERIFY_SANDBOX` vs `REJECT` decisions (1 wins, 1 receives `409`), enforces `P2002` settled UTR conflict (`409`), and flags UTR mismatches (`RECONCILIATION_REQUIRED` / `UTR_MISMATCH_INVESTIGATION` + `AuditLog`) without silent overwrite.
6. **M-3 Capacity & Entitlement Guard:** Enforces `plan.maxLocations`, `plan.maxMembers`, `SUSPENDED` block (`403`), `EXPIRED` trial allowance for `BILLING` (vs non-billing write block), and cross-tenant isolation (`404`).
7. **Route-Level & Resilience Tests:** Exercises real App Router route handlers (`/api/saas/sandbox-orders`, `/api/webhooks/youpi-pg`, `/api/platform/sandbox-orders`, `/api/platform/sandbox-orders/[id]/reconcile`), durable rate limiter + `requireSuperAdminApi`, out-of-order events, and DB outage fail-closed (`500`/`503`).
8. **Client Secret Isolation:** Verifies client UI bundles never reference `YOUPI_PG_SANDBOX_API_KEY`, `YOUPI_PG_SANDBOX_WEBHOOK_SECRET`, or server-only YouPI-PG modules.

---

## 3. PostgreSQL 16 CI Validation Status (Pending Runtime Execution)

The following suites require a live PostgreSQL 16 server (`psql` / Docker PG16 absent locally) and remain pending CI execution on GitHub Actions:
- `npx prisma migrate deploy` (including `20261127000100_youpi_pg_sandbox_orders`)
- `npm run db:validate:phase2`
- `npm run db:validate:phase3`
- `npm run db:validate:phase4-d1`
- `npm run db:validate:phase4-d3`
- `npm run db:validate:phase4-d4-d9` (includes preserved user fixture fix in `scripts/validate-phase4-d4-d9-pg.ts`)
- `scripts/validate-youpi-pg-sandbox-pg.ts` (real PG16 advisory lock race serialization, open-order & settled-UTR partial unique indexes, CHECK constraints, and atomic conditional `updateMany` verification)
- `payment-edge-cases` & `payment-workflows-integration`
