> Current implementation evidence: [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) and [TESTING.md](TESTING.md). The checklist below predates this implementation branch; production promotion remains blocked on the current report’s open acceptance items.

# GymOS Production Readiness & Cutover Checklist

> **Current Posture:** **NOT PRODUCTION READY / STAGING NOT DEPLOYED.** Local Next.js build and mocked Jest suites pass, but Vercel Hobby is strictly non-commercial and Supabase Free is disposable staging only (`500 MB` DB, `1 GB` storage, `5 GB` egress, 7-day idle pause, zero automated backups). Commercial launch requires explicit user approval across infrastructure upgrades, security sign-off, and billing activation.

**Planned Production Hosting (Requires User Approval):** Vercel Pro (`bom1` region) + Supabase Pro PostgreSQL 16 & Private Storage (`ap-south-1`).

## 1. Pre-Production Blockers & Required Operator Approvals

1. **CI PostgreSQL 16 Verification (`Pending / Requires User Approval to Push`):** Commit/push local D4–D12 changes and confirm GitHub Actions runs all 5 jobs including `prisma-migrate` (`scripts/validate-phase4-d4-d9-pg.ts`, `20261126000400`, `20261126000500`) against real PostgreSQL 16 (`0` skipped assertions).
2. **Private Free-Tier Staging Sign-Off (`Pending / Requires User Approval`):** Provision Vercel Hobby + Supabase Free staging, apply migrations only upon approval, and execute all checks in `docs/GYMOS_STAGING_READINESS.md` & `docs/STAGING_ACCEPTANCE_TEST_PLAN.md`.
3. **Production Tier Upgrades (`Requires User Approval — Paid Services`):** Provision dedicated Supabase Pro production project (`ap-south-1`, PITR/daily backups) and Vercel Pro team/project — never share staging DB or storage buckets with production, and never run commercial traffic on Vercel Hobby or Supabase Free.
4. **Commercial UPI & Public Flags (`Requires User Approval`):** Keep `ENABLE_PUBLIC_SIGNUP="false"`, `ENABLE_PUBLIC_DEMO="false"`, and `SAAS_UPI_VPA` empty until approved commercial VPA details, legal copy, and Turnstile production domain keys are verified.
5. **Cron & Observability Wiring (`Pending Live Verification`):** Confirm Vercel Cron runs `/api/cron/unified` daily at `00:00 UTC` with production `CRON_SECRET` (`>= 32` chars) and monitor `JobExecution` + `ErrorLog` tables in `/super-admin`.

## 2. Production Launch Safety Rules

- Keep `ENABLE_PUBLIC_DEMO="false"` permanently in production.
- Enable `ENABLE_PUBLIC_SIGNUP="true"` only after verifying Cloudflare Turnstile production keys (`NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY`, `CLOUDFLARE_TURNSTILE_SECRET_KEY`) for the exact production domain.
- Ensure at least one verified `User.isSuperAdmin === true` operator account exists with strong password / OAuth protection before announcing launch.
- Verify database connection pooling (`pgbouncer=true` on `DATABASE_URL`) and `vercel.json` region (`bom1`) co-location with Supabase `ap-south-1`.
