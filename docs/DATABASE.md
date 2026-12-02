# Database changes

Existing PostgreSQL provider, runtime connection and direct migration connection are retained. New migrations are additive:

- `20261202000100_member_worker_foundation`: revocable member identities; extra staff branch grants; encrypted WhatsApp sending identities/connections; member consent; durable outbound queue; per-day quota; worker heartbeat.
- `20261202000200_member_notifications`: member push subscriptions and notification inbox.

Composite member/gym and sender/account foreign keys prevent cross-tenant relationships in the new models. Queue uniqueness is `(gymId, idempotencyKey)`; daily quota is `(scopeKey, day)` with `0 <= used <= 45` enforced in PostgreSQL. New financial-independent records use restrictive member deletion to preserve history.

Only the disposable local `gymos_test` database has been migrated. No remote or production database was touched. Stage a backup and run `prisma migrate deploy`, `prisma validate`, legacy-preservation and worker integration checks before promotion. Use a pooled DATABASE_URL (small connection_limit for the worker); DIRECT_DATABASE_URL is reserved for migrations. Require TLS for remote database connections.

Rollback application versions while retaining additive tables. Pause the worker before rolling back. Do not drop queue, consent or identity records as a routine rollback; unknown provider outcomes must stay quarantined. Restore from a verified backup only through an approved incident procedure.

Migration generation must preserve the manually authored composite tenant foreign keys in prior SQL migrations. The reviewed new migrations contain no DROP CONSTRAINT or DROP DEFAULT statements. A fresh full-history replay and integration check verify all 15 legacy composite tenant foreign keys remain present. Do not accept raw schema-diff output without reviewing these database-only guards.

## Approved production release gate

The Vercel build now compiles the app before running `scripts/release-database.mjs`, then publishes only if the release check succeeds. Production requires the explicit `GYMOS_APPLY_REVIEWED_MIGRATIONS=1` setting and the existing secure DIRECT_DATABASE_URL. Preview builds skip the database release. No credentials or setup endpoints are added.

The gate rejects missing/failed/unknown migration history and pending earlier migrations; only the two named additive migrations above may be applied. It checks migration status, confirms required tables, and verifies all previously existing foreign-key definitions remain unchanged. Retain the additive schema during an application rollback. A failed post-migration check stops publication and requires investigation; it does not attempt a destructive schema rollback.

Local release rehearsal: all 13 baseline migrations followed by the two approved migrations succeeded on a separate disposable PostgreSQL database, preserving all 166 baseline foreign keys. Re-running against an updated database succeeded with no pending migrations. CI runs the gate against its disposable database as well. These rehearsals are not a production backup.

Production preflight on 2 December 2026 found one additional pending migration: `20261128000100_youpi_member_payment_transactions`. It uses duplicate-safe enum creation and `CREATE TABLE/INDEX IF NOT EXISTS`, without updating/deleting old payments or balances. This reviewed additive migration is also allowlisted; the missing baseline was not silently marked applied. The production release therefore applies three pending SQL migrations when all are absent. All other earlier pending migrations still stop publication.
