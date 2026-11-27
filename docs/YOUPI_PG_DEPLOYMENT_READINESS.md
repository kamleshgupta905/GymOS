# YouPI-PG Deployment & Vercel Preview Readiness

> **Important:** Vercel Hobby is strictly for **non-commercial** evaluation/staging. Before operating commercial GymOS traffic or accepting real customer payments, migrate to an eligible commercial plan (e.g., Vercel Pro / dedicated Node host + Supabase Pro or managed PostgreSQL).

---

## 1. Compatibility Assessment

| Component | Vercel Serverless Compatible? | Notes |
|---|---|---|
| **GymOS Next.js App (`src/`)** | **Yes (Preview / Staging)** | Runs on Vercel Functions + Supabase PostgreSQL (`DATABASE_URL` pooler + `DIRECT_DATABASE_URL`) + Supabase Private Storage. Uses `youpi-pg` in `sandbox-stub` mode or HTTPS client calls to an external sandbox API. |
| **YouPI-PG Monorepo (`apps/*`)** | **Not Recommended / Incompatible for Production** | Upstream defaults to local `node:sqlite`, in-memory rate limits, local `data/.secrets/` files, background retry timers, WhatsApp Baileys persistent socket, and Chrome CDP observers (`gmail-observer`, `sms-observer`). Upstream `docs/DEPLOYMENT.md` explicitly warns its `vercel.json` is beta and requires persistent DB + separate workers before real payments. |
| **YouPI-PG Observers (Android/Gmail/SMS)** | **No (Prohibited in Sandbox)** | Require long-running Node processes / Chrome CDP / Android device; **cannot** run in Vercel Functions and are excluded from this sandbox phase. |

---

## 2. Separate-Service Architecture (If Running Live YouPI-PG Sandbox HTTP Server)

```text
[Owner Browser] ──HTTPS──▶ [Vercel Preview: GymOS Next.js App]
                                 │  │
           (Prisma / PG) ────────┘  └────HTTPS (POST /api/v1/payments, sandbox-http)
                 ▼                                     ▼
   [Supabase PostgreSQL + Storage]       [Separate Persistent Node.js Host]
                                         (Dedicated VPS / Railway / Render Paid
                                          running YouPI-PG payment-api + PG DB)
                                                       │
                                                       ▼  (Signed HMAC Webhook)
                                         [POST /api/webhooks/youpi-pg on GymOS]
```

*(In `YOUPI_PG_MODE="sandbox-stub"`, no separate Node.js host is needed at all.)*

---

## 3. Environment Variable Names for Vercel Preview (Sandbox Only)

- **Database & Auth:** `DATABASE_URL`, `DIRECT_DATABASE_URL`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`, `CRON_SECRET`, `QR_SECRET`
- **Storage & Protection (kept safe):** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `ENABLE_PUBLIC_SIGNUP="false"`, `ENABLE_PUBLIC_DEMO="false"`, `ALLOW_DEMO_ACCOUNT_AUTO_LINK="false"`
- **Manual UPI fallback (disabled):** `SAAS_UPI_VPA=""`, `SAAS_UPI_PAYEE_NAME="GymOS"`
- **YouPI-PG Sandbox (server-only, sandbox-only):** `YOUPI_PG_SANDBOX_MODE`, `YOUPI_PG_MODE`, `YOUPI_PG_SANDBOX_BASE_URL` (only if `sandbox-http`), `YOUPI_PG_ALLOWED_SANDBOX_HOSTS` (mandatory exact host allowlist when `sandbox-http`), `YOUPI_PG_ALLOWED_CHECKOUT_ORIGINS` (explicit `https://` origin allowlist when validating `checkoutUrl`), `YOUPI_PG_SANDBOX_MERCHANT_ID`, `YOUPI_PG_SANDBOX_API_KEY`, `YOUPI_PG_SANDBOX_WEBHOOK_SECRET`, `YOUPI_PG_RECEIVING_ACCOUNT_REF`, `YOUPI_PG_ALLOWED_RETURN_ORIGINS`, `YOUPI_PG_WEBHOOK_MAX_SKEW_MS`

---

## 4. Expected Commercial Launch Costs (Reference Only — Not Provisioned)

- **Vercel Pro:** Required for commercial SaaS operation (~$20/user/month base + usage overages; Hobby is non-commercial only).
- **Supabase Pro:** Recommended for production PITR backups, higher connection limits, and SLA (~$25/month base + compute/storage).
- **Separate Persistent Node.js Host (only if self-hosting YouPI-PG HTTP gateway instead of a licensed PG):** Paid persistent compute + managed disk/DB (e.g., ~$7–$25+/month depending on provider) because ephemeral free tiers lose SQLite state (`SECURITY_REMEDIATION_REPORT.md`).

---

## 5. Preview Checklist (Before Any Approved Staging Deploy)

- [ ] `ENABLE_PUBLIC_SIGNUP="false"` and `ENABLE_PUBLIC_DEMO="false"`
- [ ] `SAAS_UPI_VPA=""` (no real receiving VPA active)
- [ ] `YOUPI_PG_SANDBOX_MODE="false"` (or `"true"` with `YOUPI_PG_MODE="sandbox-stub"` and synthetic non-live credentials)
- [ ] `YOUPI_PG_LIVE_MODE` unset (must never be `"true"`)
- [ ] No observer services (`gmail-observer`, `sms-observer`, Android APK) deployed or paired
- [ ] `npm run typecheck`, `npm run lint`, `npm run test:ci`, `npm run build`, and PostgreSQL 16 CI green
