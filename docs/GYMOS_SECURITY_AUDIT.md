# GymOS Security Audit & Control Matrix (D4–D12 Update)

**Status:** Local static security gates and mocked Jest suites passed (`typecheck`, `typecheck:scripts`, `audit:d4-write-gates`, `audit:mutating-zod`, `audit:tenant-scope:p0`, `audit:grandfather-shrink`, `audit:route-line-limit`, ESLint `0` errors). Real PostgreSQL 16 and live cloud checks remain pending CI / staging execution.

## 1. Security Invariants Verified

1. **Privilege Escalation Prevention (Super Admin D7):** `requireSuperAdminApi()` (`src/lib/saas/super-admin-auth.ts`) and `/super-admin` page loader never trust JWT `isSuperAdmin` claims alone; they re-query PostgreSQL `User.findUnique` verifying both `isSuperAdmin === true` AND `isActive === true`. Deactivated Super Admins, tenant `OWNER`s, and tenant `ADMIN`s receive strict `403`.
2. **Payment & Trial Anti-Tampering (D1–D6):**
   - Signup & trial endpoints use `.strict()` Zod schemas; client-supplied trial timestamps, plan IDs in signup, or subscription prices are ignored or rejected.
   - All expiration comparisons evaluate against PostgreSQL `NOW()`.
   - Owner self-approval (`submittedByUserId === verifierUserId`) is explicitly rejected (`403`) inside `verifySaasUpiPaymentByActor`.
   - Uploading proof (`POST /api/saas/payments/proof`) writes exclusively to `accounts/<accountId>/saas-upi/<paymentId>/<uuid>.<ext>` after magic-byte content inspection (`validateUploadFile`), binds `SaasUpiPayment.id` to `<paymentId>` on submission, checks `privateObjectExists`, and blocks cross-tenant proof keys (`403 INVALID_PROOF_KEY`), missing/unattached keys (`404`), and proof reuse (`409 PROOF_ALREADY_USED`).
   - Account plan limits (`maxMembers` / `maxLocations`) are serialized via transaction-scoped PostgreSQL advisory locks (`saas_limit:<accountId>:members|locations`) across member admission, member restore (`POST /api/restore/member/[id]`), branch creation, plan selection, and Super Admin payment verification, while pending SaaS UPI payment uniqueness per workspace is enforced via advisory lock (`saas_upi_pending:<accountId>`) and partial unique index `SaasUpiPayment_one_pending_per_account_idx`.
   - `SAAS_UPI_VPA` and `SAAS_UPI_PAYEE_NAME` remain unconfigured (`configured: false`) in source control; no personal VPA or secret token exists anywhere in the repo.
3. **Mutating Route & Write-Gate Coverage (D4):**
   - `scripts/audit-d4-write-gates.mjs` scans all mutating routes under `src/app/api/**` and `src/app/actions.ts` confirming every non-exempt mutating entry point enforces `requireActiveSessionWriteAccess`, `enforceAccountOperation`, `enforceGymWriteEntitlement`, or `createApiHandler`.
   - `scripts/check-mutating-routes-zod.mjs` confirms 100% of mutating routes validate payloads with Zod or delegate cleanly to domain handlers with zero `z.any()`.
4. **Tenant Scope Audit & Legacy Grandfather Discipline:**
   - `npm run audit:tenant-scope:p0` exits `0` (0 P0 tenant scope violations).
   - `npm run audit:grandfather-shrink` reports `65` grandfathered routes (down from `71` baseline; `0` regression).
   - `npm run audit:route-line-limit` reports `0` newly added D4–D9 routes exceeding the 80-line limit.

## 2. Residual Non-Code Operational Controls Required Prior to Live Launch

- Provision dedicated staging/production Supabase PostgreSQL 16 + `gymos-private` bucket with RLS/private access only (no public bucket policies).
- Generate unique `NEXTAUTH_SECRET`, `CRON_SECRET`, `QR_SECRET` (>= 32 chars each) in Vercel environment settings without committing `.env*` files.
- Keep `ENABLE_PUBLIC_SIGNUP` and `ENABLE_PUBLIC_DEMO` disabled (`false`) until staging acceptance tests complete and approved commercial `SAAS_UPI_VPA` details are configured by the workspace owner.
