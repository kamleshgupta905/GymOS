# GymOS Database, Storage & Zero-Paid-Infra Runbook

## 1. Supabase Storage Policy (Private Bucket Only)

- **Bucket:** `gymos-private` (private — public listing and unauthenticated reads disabled).
- **Path Namespacing:**
  - Gym branding logos: `gyms/<gymId>/logos/<uuid>.<ext>`
  - Member photos: `gyms/<gymId>/members/<memberId>/<uuid>.<ext>`
  - SaaS UPI payment proofs: `saas-upi/<accountId>/<paymentId>/<uuid>.<ext>`
- **Server-Side Upload Validation:**
  - Allowed MIME & magic-byte signatures: `image/png`, `image/jpeg`, `image/webp`.
  - Max sizes: `2 MB` for gym logos and member photos; `5 MB` for UPI payment proofs.
- **Access Control:**
  - All reads use short-lived signed URLs (`60–300s` TTL) minted on the server only after verifying `session` and `userCanAccessGym(userId, gymId)` (or `isSuperAdmin` for SaaS UPI proofs).
- **Supabase Free-Tier Limits & Guardrails:**
  - Storage: `1 GB` total · Monthly bandwidth/egress: `5 GB` · Max object size: `50 MB`.
  - Quota/upload failures are logged to `ErrorLog` and surfaced to Super Admin; the app never silently upgrades or switches to a paid storage provider.
  - Adapter remains modular (`StorageAdapter` interface) for future Cloudflare R2 migration if approved.

## 2. Database Backup & Migration Safety

Before running any migration on staging or production:

1. **Test locally / staging first:**
   ```bash
   npx prisma migrate deploy
   npm run test:ci
   ```
2. **Take a verified `pg_dump` backup:**
   ```bash
   pg_dump "$DIRECT_DATABASE_URL" --format=custom --no-owner --no-privileges -f "backup_$(date +%Y%m%d_%H%M%S).dump"
   pg_restore --list "backup_*.dump" | head -n 20
   ```
3. **Preserve existing customer data:**
   - All GymOS migrations must be additive-first with deterministic backfills.
   - Expired trials must never delete tenant rows (`Member`, `Payment`, `Bill`, `Attendance`, `Workout`).

## 3. Storage Backup Strategy

- Primary accounting and member records live strictly in PostgreSQL (`pg_dump`), never exclusively in object storage.
- For uploaded files (`logoUrl`, `photo`, UPI `screenshotPath`), store object keys in PostgreSQL and periodically export the `gymos-private` bucket via Supabase Storage API / rclone using `SUPABASE_SERVICE_ROLE_KEY` in a trusted offline/admin job.
