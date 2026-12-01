# Database changes

Existing PostgreSQL provider, runtime connection and direct migration connection are retained. New migrations are additive:

- `20261202000100_member_worker_foundation`: revocable member identities; extra staff branch grants; encrypted WhatsApp sending identities/connections; member consent; durable outbound queue; per-day quota; worker heartbeat.
- `20261202000200_member_notifications`: member push subscriptions and notification inbox.

Composite member/gym and sender/account foreign keys prevent cross-tenant relationships in the new models. Queue uniqueness is `(gymId, idempotencyKey)`; daily quota is `(scopeKey, day)` with `0 <= used <= 45` enforced in PostgreSQL. New financial-independent records use restrictive member deletion to preserve history.

Only the disposable local `gymos_test` database has been migrated. No remote or production database was touched. Stage a backup and run `prisma migrate deploy`, `prisma validate`, legacy-preservation and worker integration checks before promotion. Use a pooled DATABASE_URL (small connection_limit for the worker); DIRECT_DATABASE_URL is reserved for migrations. Require TLS for remote database connections.

Rollback application versions while retaining additive tables. Pause the worker before rolling back. Do not drop queue, consent or identity records as a routine rollback; unknown provider outcomes must stay quarantined. Restore from a verified backup only through an approved incident procedure.

Migration generation must preserve the manually authored composite tenant foreign keys in prior SQL migrations. The reviewed new migrations contain no DROP CONSTRAINT or DROP DEFAULT statements. A fresh full-history replay and integration check verify all 15 legacy composite tenant foreign keys remain present. Do not accept raw schema-diff output without reviewing these database-only guards.
