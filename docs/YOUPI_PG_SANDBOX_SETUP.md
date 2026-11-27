# YouPI-PG Sandbox Setup Guide (GymOS)

> **Sandbox Only:** Never set live payment credentials, bank credentials, UPI VPA, OTPs, or production secrets in `.env` or Vercel Preview unless explicitly approved.

---

## 1. Required Environment Variable Names (No Secret Values)

| Variable | Sandbox-Only? | Required When Enabled | Purpose |
|---|---|---|---|
| `YOUPI_PG_SANDBOX_MODE` | Yes | `"true"` | Master fail-closed gate. Must be `"true"` for any YouPI-PG sandbox action; `"false"` disables integration. |
| `YOUPI_PG_MODE` | Yes | `"sandbox-stub"` or `"sandbox-http"` | Selects offline deterministic sandbox stub (`sandbox-stub`) or external DNS-pinned HTTPS sandbox API (`sandbox-http`). |
| `YOUPI_PG_SANDBOX_BASE_URL` | Yes | `sandbox-http` only | Bare HTTPS origin of an allowlisted sandbox YouPI-PG instance. Rejects HTTP, localhost, private/metadata IPs, and DNS rebinding. |
| `YOUPI_PG_ALLOWED_SANDBOX_HOSTS` | Yes | `sandbox-http` only | Required exact comma-separated HTTPS hostname allowlist (no wildcards, paths, ports, or literal IPs). |
| `YOUPI_PG_ALLOWED_CHECKOUT_ORIGINS` | Yes | Optional (`sandbox-http`) | Origin allowlist enforced on any provider-returned `checkoutUrl` (defaults to `YOUPI_PG_SANDBOX_BASE_URL` origin). |
| `YOUPI_PG_SANDBOX_MERCHANT_ID` | Yes | Yes | Sandbox merchant identifier sent via `X-Merchant-Id`. |
| `YOUPI_PG_SANDBOX_API_KEY` | Yes | Yes | Server-only API key (`>= 16` chars, non-placeholder, distinct from webhook secret). |
| `YOUPI_PG_SANDBOX_WEBHOOK_SECRET` | Yes | Yes | Server-only HMAC-SHA256 webhook verification secret (`>= 32` chars, non-placeholder). |
| `YOUPI_PG_RECEIVING_ACCOUNT_REF` | Yes | Optional | Opaque non-sensitive label (e.g., `SANDBOX-RECEIVING-ACCOUNT-01`). Never put raw VPA or bank account numbers here. |
| `YOUPI_PG_ALLOWED_RETURN_ORIGINS` | Yes | Optional | Comma-separated origin allowlist for sandbox return URLs. |
| `YOUPI_PG_WEBHOOK_MAX_SKEW_MS` | Yes | Optional | Replay freshness tolerance (`10000`–`7200000` ms, default `7200000`). |
| `SAAS_UPI_VPA` / `SAAS_UPI_PAYEE_NAME` | Existing fallback | Keep unset (`""`) | Existing manual UPI fallback remains preserved and unconfigured until explicitly approved. |

---

## 2. Guardrails Enforced by Code

- `YOUPI_PG_LIVE_MODE=true` is rejected immediately (`YOUPI_LIVE_MODE_PROHIBITED`).
- Missing, short, or placeholder secrets (`placeholder`, `changeme`, `merchant_webhook_secret_for_wallet_store`, etc.) fail closed (`503`).
- Using the same value for `YOUPI_PG_SANDBOX_API_KEY` and `YOUPI_PG_SANDBOX_WEBHOOK_SECRET` is rejected (`YOUPI_SHARED_CREDENTIAL_FORBIDDEN`).
- Client React components (`"use client"`) never import `src/lib/saas/youpi-pg/config.ts` and never read `YOUPI_PG_*` secrets.

---

## 3. Local Sandbox Testing (Without Observers)

1. Apply migrations on a **disposable local PostgreSQL 16** database (`npx prisma migrate deploy` + `npm run db:seed:gymos`).
2. Keep `ENABLE_PUBLIC_SIGNUP="false"`, `ENABLE_PUBLIC_DEMO="false"`, and `SAAS_UPI_VPA=""`.
3. Set `YOUPI_PG_SANDBOX_MODE="true"`, `YOUPI_PG_MODE="sandbox-stub"`, and generated synthetic sandbox keys.
4. No Android APK, Gmail OAuth, Chrome CDP, SMS gateway, or WhatsApp Baileys service is started or connected.
