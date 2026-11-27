# GymOS Staging Supabase Private Storage Guide

**Implementation Files:**
- [src/lib/storage/private-storage.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/lib/storage/private-storage.ts)
- [src/lib/storage/tenant-storage-service.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/lib/storage/tenant-storage-service.ts)
- [src/lib/storage/object-keys.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/lib/storage/object-keys.ts)
- [src/lib/storage/validation.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/lib/storage/validation.ts)
- [src/lib/storage/types.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/lib/storage/types.ts)
- Routes: `POST/DELETE /api/members/photo`, `POST/DELETE /api/gym/logo`, `POST /api/storage/signed-url`, `GET /api/gym/profile`, `GET /api/members/[id]`

---

## 1. Enforced Storage Invariants & Policy Limits

| Property / Asset Kind | Enforced Setting in Source |
|---|---|
| **Bucket Name** | `SUPABASE_STORAGE_BUCKET` (defaults to `gymos-private`; validated by `^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$`) |
| **Public Access** | **Private only** — `getPublicUrl()` is never used anywhere in `src/` |
| **Service Role Key** | `SUPABASE_SERVICE_ROLE_KEY` read strictly server-side (`readEnvVar`), never exposed to client bundles |
| **Signed Read URL TTL** | Clamped strictly within **`60` to `300` seconds** (default **`120`s**) |
| **Timeout / Fail Closed** | `8000` ms fetch abort timeout -> `504 STORAGE_TIMEOUT`; missing config -> `503 STORAGE_NOT_CONFIGURED` |
| **Object Key Structure** | Server-generated UUID filenames under tenant prefixes (`accounts/<accountId>/gyms/<gymId>/...` or `accounts/<accountId>/saas-upi/...`) |
| **`member_photo` limit** | **512 KB** (`512_000` bytes); `image/jpeg`, `image/png`, `image/webp`, `image/gif` *(within Vercel 4.5 MB cap)* |
| **`gym_logo` limit** | **2 MB** (`2 * 1024 * 1024` bytes); `image/jpeg`, `image/png`, `image/webp` *(within Vercel 4.5 MB cap)* |
| **`tenant_document` limit** | **5 MB** (`5 * 1024 * 1024` bytes in `types.ts`); `application/pdf`, `image/jpeg`, `image/png`, `image/webp` *(intentionally unimplemented — no upload route exists; must use direct-to-storage signed upload URLs to bypass Vercel's `4.5 MB` serverless body limit)* |
| **`saas_upi_proof` limit** | **4 MB** enforced by `VERCEL_SAFE_UPI_PROOF_MAX_BYTES` in `POST /api/saas/payments/proof` (`types.ts` cap `5 MB`, serverless upload strictly `<= 4 MB`); `image/jpeg`, `image/png`, `image/webp` |
| **Blocked Formats** | SVG, HTML, polyglot scripts, wrong extension/magic-byte mismatches (`400 STORAGE_VALIDATION_ERROR`) |

> [!NOTE]
> **Vercel 4.5 MB Serverless Request Body Limit:** `member_photo` (`512 KB`), `gym_logo` (`2 MB`), and `saas_upi_proof` (`4 MB` via `VERCEL_SAFE_UPI_PROOF_MAX_BYTES` in `src/lib/saas/upi-payments.ts`) fit cleanly below Vercel's `4.5 MB` serverless payload ceiling. `tenant_document` (`5 MB` in `src/lib/storage/types.ts`) intentionally has no upload endpoint yet and **must** use direct-to-storage signed upload URLs (never multipart proxying through a Vercel serverless route) when implemented. Proof screenshots never activate a subscription on their own — manual Super Admin verification is mandatory.

---

## 2. Exact Staging Dashboard Setup Steps & Free-Tier Limits (Manual — Awaiting Approval)

1. Open your dedicated **Staging Supabase Free** project (provisioned in **South Asia Mumbai `ap-south-1`** if available to align with Vercel `bom1`).
2. **Free-Tier Limits to Expect:** `500 MB` PostgreSQL database, **`1 GB` file storage**, `5 GB` egress, pauses after `7` days of inactivity, and zero automated backups (disposable staging only).
3. Go to **Storage -> New bucket**:
   - Enter Bucket name: **`gymos-private`** (exact match).
   - Keep **"Public bucket" UNCHECKED / OFF**.
4. **Do not create anonymous/public RLS SELECT policies** on `storage.objects` for `gymos-private`; server routes authenticate requests and mint short-lived signed URLs via `SUPABASE_SERVICE_ROLE_KEY`.
5. Copy from **Project Settings -> API** (staging project only) into Vercel `gymos-staging` environment variables:
   - `NEXT_PUBLIC_SUPABASE_URL` (`https://<staging-ref>.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only env var; never `NEXT_PUBLIC_*`)
   - `SUPABASE_STORAGE_BUCKET="gymos-private"`

---

## 3. Live Staging Storage Test Matrix (10 Required Cases)

| # | Test Case | Expected Result |
|---|---|---|
| 1 | Authorized `OWNER` uploads valid PNG/JPEG/WebP gym logo (`<= 2 MB`) via `POST /api/gym/logo` | `200`, private UUID object created under `accounts/<accA>/gyms/<gymA>/logos/<uuid>.<ext>`, returns `60–300`s signed URL |
| 2 | Unauthorized user (`STAFF`/`RECEPTIONIST`/`TRAINER`/`MEMBER`) calls `POST /api/gym/logo` | `403 Forbidden`, no object uploaded to bucket |
| 3 | Gym A user requests `POST /api/storage/signed-url` with Gym B's storage key | `403 Access denied for requested gym` |
| 4 | Fetch the returned `signedUrl` within TTL (`<= 120s`), then re-fetch after TTL expires | `200 OK` within TTL; HTTP `400`/`403` after expiry from Supabase Storage |
| 5 | Upload `image/svg+xml` or `text/html` disguised as `.png` | `400 Validation failed` (magic-byte check rejects SVG/HTML/mismatch) |
| 6 | Upload `> 512 KB` member photo or `> 2 MB` gym logo | `400` or `413` payload size error cleanly before storing |
| 7 | Upload corrupted/arbitrary binary claiming `image/png` | `400` invalid file signature rejection |
| 8 | Non-admin (`TRAINER`/`STAFF`/`MANAGER` or foreign tenant user) calls `DELETE /api/gym/logo` or unauthorized `DELETE /api/members/photo` | `403 Forbidden`, DB key and storage object unchanged |
| 9 | Unset `SUPABASE_SERVICE_ROLE_KEY` temporarily in isolated test harness and upload | Fails closed with `503 Private storage is not configured`, no partial DB key saved |
| 10 | Simulate slow/unreachable upstream storage timeout (`8000` ms timeout in adapter) | Fails safely with `504 Storage provider timed out`, DB reference remains clean |

---

## 4. Rollback / Recovery
- Revoke/rotate staging `SUPABASE_SERVICE_ROLE_KEY` immediately in Supabase Dashboard if compromised.
- If a file cleanup fails after DB pointer removal (logged cleanly by `cleanupReplacedTenantObject`), orphaned bucket objects stay isolated and inaccessible behind private bucket permissions until swept by storage reconciliation.
