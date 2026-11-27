# YouPI-PG Security Review for GymOS

> **Inspected upstream repository:** `https://github.com/youpi-pg/YouPI-PG`
> **Inspected commit SHA:** `405327c27d78ae9d0dccdb1e2d2426cefc359477` (`main`, 2026-11-01T06:14:09Z)
> **Upstream status:** Experimental research project — **not** bank-approved, NPCI-certified, audited, or production-ready.

---

## 1. Runtime, Persistence & Licensing Summary

- **Node.js & Package Manager:** `engines.node >= 24.22.1` (README notes `>= 22.13.0` for unflagged `node:sqlite`), npm workspaces (`packages/*`, `apps/*`), root `package.json` uses TypeScript `^7.0.2` and `allowScripts` for `better-sqlite3@12.11.1` / `protobufjs`.
- **Services & Ports:** Multi-process architecture: Payment API (`6100`), Checkout Portal (`7000`), Merchant Admin (`6001`), Showcase Demo Store (`5000`), Control Center (`8090`), SMS Observer (`6002`), Gmail Observer (`6003`), plus Android APK (`apps/android-observer-app`).
- **Persistence:** Defaults to local SQLite WAL (`data/youpi_pg.sqlite` via `USE_SQLITE_FALLBACK=true`), with `packages/db/src/schema.sql` targeting PostgreSQL.
- **License Blocker:** Root `package.json` declares `"license": "Commercial"` and `"private": true`, and `LICENSE` / `LICENSE.md` are absent (`404 Not Found`) at commit `405327c27d78ae9d0dccdb1e2d2426cefc359477`. **No YouPI-PG source files may be copied or redistributed inside GymOS (`Apache-2.0`).** GymOS integrates only via clean-room TypeScript code against YouPI-PG's documented HTTP/webhook contract.

---

## 2. Security Findings (Grouped by Severity)

### Critical
1. **Bank Settlement Not Proven by Observers or Webhooks**
   - `OBSERVED_SUCCESS` comes from SMS/Gmail/Android notification parsing and carries `settlementState: "NOT_RECONCILED"`. Even YouPI-PG `RECONCILED` relies on operator-uploaded bank CSVs rather than an authenticated bank API.
   - **GymOS Mitigation:** `OBSERVED_SUCCESS` never activates a subscription; external `RECONCILED`/`SUCCESS` webhooks map to `RECONCILIATION_REQUIRED`; only active non-self Super Admins can record independent reconciliation, and sandbox orders (`isSandbox = true`) are blocked from live fulfillment.
2. **No OSI Open-Source License / `"license": "Commercial"` Conflict**
   - `README.md` references `LICENSE`, but the file is missing and `package.json` states `"license": "Commercial"`, `"private": true`.
   - **GymOS Mitigation:** Zero YouPI-PG files copied; clean-room adapter in GymOS.

### High
3. **Ephemeral Persistence & Multi-Process Assumptions on Serverless / Free Hosting**
   - YouPI-PG's `render.yaml` and `Dockerfile` default to SQLite on local disk (`USE_SQLITE_FALLBACK=true`), in-process timers (`TimingEngine`), local `.secrets` files (`packages/common/src/secrets.js`), and WhatsApp Baileys sessions. Ephemeral serverless hosts lose payment sessions, webhook outbox rows, and generated secrets on restart.
   - **GymOS Mitigation:** GymOS stores all orders, idempotency keys, and audit events in GymOS's durable Supabase PostgreSQL database (`SaasPaymentOrder`, `SaasPaymentOrderEvent`), and does not host YouPI-PG services inside GymOS Vercel functions.
4. **Legacy Merchant API Key Fallback to Webhook Secret**
   - Upstream `packages/db/src/repositories/merchant.repository.js` accepts `webhookSecret` in `verifyApiKey` for legacy compatibility. Sharing one secret across outbound API auth and inbound webhook HMAC increases blast radius.
   - **GymOS Mitigation:** `assertYoupiPgSandboxConfig` explicitly rejects configurations where `YOUPI_PG_SANDBOX_API_KEY === YOUPI_PG_SANDBOX_WEBHOOK_SECRET`.
5. **Sensitive Observer Access Scope (Android, Gmail OAuth, Chrome CDP, WhatsApp)**
   - Upstream observers request cellular SMS broadcast/notification access, Gmail OAuth2 / Chrome CDP inbox scraping, Google Messages Web CDP, and WhatsApp Baileys sockets—exposing customer PII, OTPs, and banking alerts if compromised.
   - **GymOS Mitigation:** All observers, Baileys sockets, bank logins, and Android APKs are strictly **excluded and prohibited** in this sandbox phase.

### Medium
6. **Outbound Webhook SSRF / DNS Rebinding Risk**
   - Upstream `validateOutboundWebhookUrl` blocks literal loopback/RFC1918/link-local hosts unless `YOUPI_ALLOW_PRIVATE_WEBHOOKS=true`, but does not independently resolve DNS against DNS rebinding at connect time (`SECURITY_AUDIT.md`).
   - **GymOS Mitigation:** GymOS validates `YOUPI_PG_SANDBOX_BASE_URL` against private/metadata ranges, enforces HTTPS outside non-production loopback, disables HTTP redirects (`redirect: "error"`), and bounds timeouts (`8000ms`).
7. **In-Memory Process-Local Rate Limiting in Upstream `apps/payment-api/src/server.js`**
   - Resets on restart and does not coordinate across serverless instances.
   - **GymOS Mitigation:** GymOS endpoints (`/api/saas/sandbox-orders`, `/api/webhooks/youpi-pg`, `/api/platform/sandbox-orders/[id]/reconcile`) use PostgreSQL-backed `withDurableRateLimit` (`RateLimitBucket`).
8. **Auto-Generated File Secrets & Legacy Default Fallback Prevention**
   - Upstream `packages/common/src/secrets.js` falls back to `data/.secrets/` files on disk if env vars are unset (unsafe on serverless). Upstream tests note `merchant_webhook_secret_for_wallet_store` legacy default.
   - **GymOS Mitigation:** Fails closed unless explicit `YOUPI_PG_SANDBOX_MODE=true` and non-placeholder env vars (`>= 32`-char webhook secret) are configured.
9. **Observer Health Gate (`503 OBSERVERS_UNHEALTHY`)**
   - Upstream `POST /api/v1/payments` with `method: "UPI"` can block checkout when `observerHealthEnforced()` sees no active observer heartbeat.
   - **GymOS Mitigation:** `YoupiPgSandboxProvider` uses `method: "MANUAL_UPI"` in `sandbox-http` mode and supports `sandbox-stub` mode with zero observer dependencies.

### Low
10. **Strict Browser & Return Allowlists (`YOUPI_ALLOWED_ORIGINS`, `YOUPI_ALLOWED_RETURN_ORIGINS`)**
    - Empty allowlists reject browser CORS / `returnUrl`. GymOS `sandbox-stub` avoids hosted checkout redirects, and `sandbox-http` enforces explicit allowlisting.
11. **Log Hygiene**
    - GymOS never logs full webhook bodies, UPI VPA, API keys, webhook secrets, or user PII in `SaasPaymentOrderEvent.summaryJson` or server logs.

---

## 3. Implementation & Verification Matrix

- **Implemented:** Clean-room adapter, fail-closed sandbox config, PostgreSQL `SaasPaymentOrder`/`SaasPaymentOrderEvent`, raw-body HMAC V1+V2 webhook handler, Super Admin independent reconciliation workflow, UI badges, unit/security test suite.
- **Sandbox-Only:** `isSandbox = true` orders; no live commercial subscription activation.
- **Not Implemented:** Bank statement auto-fetch, live VPA/QR collection, Android/Gmail/SMS/WhatsApp observers, automatic fulfillment.
- **Production Blockers Remaining:** Licensing clarification with `youpi-pg/YouPI-PG` authors, dedicated persistent Node.js + PostgreSQL hosting for YouPI-PG (if self-hosted in HTTP mode), legal/NPCI/acquirer compliance sign-off, independent penetration test, and live PostgreSQL 16 CI verification.
