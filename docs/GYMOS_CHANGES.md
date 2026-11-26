# GymOS Modifications Notice (Apache-2.0 §4(b))

GymOS is derived from **Fitness360 (`gymkhana-fitness-360/gymkhana`)** under the Apache License, Version 2.0 (`LICENSE` and `NOTICE` preserved).

## Phase 1 Changes

- **Branding:** Updated `src/lib/site-config.ts`, `.env.example`, `src/app/login/page.tsx`, `src/app/signup/page.tsx`, `src/app/forgot-password/page.tsx`, and `src/components/app-sidebar.tsx` from Fitness360/Gymkhana to **GymOS** with `ENABLE_PUBLIC_SIGNUP="false"` and `ENABLE_PUBLIC_DEMO="false"` until Phase 3 security gates pass.
- **Zero-Paid-Infrastructure Dependency Cleanup:**
  - Removed `@browserbasehq/sdk`, `inngest`, `@upstash/redis`, `@upstash/ratelimit`, `@ai-sdk/anthropic`, `@ai-sdk/openai`, and `ai` from `package.json`.
  - Replaced `src/lib/middleware/edge-rate-limit-upstash.ts` with `src/lib/middleware/pg-rate-limit.ts` (PostgreSQL atomic rate limiter + fail-safe in-memory fallback).
  - Disabled WhatsApp (`src/lib/whatsapp.ts`, `src/lib/whatsapp/meta-cloud.ts`), outbound Email (`src/lib/email/send.ts`), Inngest endpoint (`src/domains/platform/jobs/inngest-serve.ts`), and paid LLM inference (`src/lib/inference/*`, `src/lib/assistant/llm.ts`).
- **Email-Free Password Recovery:**
  - Updated `src/domains/identity/handlers/password-reset.ts` and added `src/app/api/auth/admin-recovery/route.ts` for audited, password-exposure-free administrative recovery tokens (15-minute single-use SHA-256 hashes).
- **CI/CD & Documentation:**
  - Disabled automatic production deploys in `.github/workflows/deploy-production.yml` (`workflow_dispatch` manual gate only).
  - Added `docs/DATABASE_AND_STORAGE.md` and `DEVELOPMENT_STATUS.md`.
