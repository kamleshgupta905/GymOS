# Runtime variables

Keep actual values in Vercel secure environment settings and an AWS runtime secret, never Git.

| Variable | Scope / purpose |
| --- | --- |
| DATABASE_URL | Existing pooled PostgreSQL runtime URL; TLS required remotely; worker should have a restricted role |
| DIRECT_DATABASE_URL | Existing direct connection for approved migrations only |
| NEXTAUTH_SECRET / NEXTAUTH_URL | Existing owner auth; HTTPS URL in production |
| MEMBER_SESSION_SECRET | Optional independent member signing secret, 32+ random characters |
| CRON_SECRET | Existing authenticated maintenance cron |
| QR_SECRET | Dedicated attendance QR signing key |
| WHATSAPP_ENCRYPTION_KEY | 32 random bytes encoded as base64; same key on app and worker, separate from auth secret |
| META_GRAPH_API_VERSION | Explicit currently supported Graph API version |
| NEXT_PUBLIC_VAPID_PUBLIC_KEY | Public Web Push application key |
| VAPID_PRIVATE_KEY / VAPID_SUBJECT | Server-only push signing key and contact URI |
| GYMOS_WORKER_IMAGE | Immutable worker image digest for compose |
| GYMOS_DISPOSABLE_DB | Set to 1 only for disposable integration tests; never in production |

Meta access tokens are entered through the authenticated connection UI and stored encrypted per sending identity. The legacy global META_WABA variables are not enabled by this implementation. Preserve all existing Supabase, OAuth, SaaS and payment variables from the current deployment; see .env.example and prior setup guides.
