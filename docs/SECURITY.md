# Security and privacy

See GYMOS_AUDIT.md for severity and IMPLEMENTATION_STATUS.md for actual verification.

- Every new member data request binds signed identity, gym, revocation version and non-archived member through PostgreSQL. Owner communication endpoints require account admin role and SaaS write entitlement.
- Reset links use random 256-bit tokens stored as SHA-256 hashes, expire after an hour and are atomically consumed. Passwords use bcrypt cost 12. Auth endpoints use the shared PostgreSQL rate limiter. Staff must verify the member before sharing a reset link privately.
- Additional staff branch grants have composite foreign keys tying membership and branch to one account. Legacy branch restrictions remain effective.
- No authenticated HTML or API response is persisted by service workers. Public fallback caches are purged on upgrade. New mutations check same-origin where member cookies apply; cookies are HttpOnly/Secure/SameSite=Lax.
- Meta access tokens are encrypted separately from application signing credentials. Never log token payloads, recipient data or full provider errors. Only sanitized provider error codes enter the queue.
- Push subscriptions permit only known HTTPS browser push gateways. Lock-screen notifications contain generic text; details require login. Logout removes subscriptions. Stale delivery devices are deleted on 404/410.
- Never use the production database for tests. Never run seed/reset/db-push scripts against it. Back up and stage migrations first.

Open limitations: historical financial cascade deletion paths need a complete retention review; all legacy authorization routes need live adversarial verification; full privacy/legal review is pending. Automated dependency scans are not a security certification. Remaining Prisma tooling advisories require a planned major-version migration, not an untested forced upgrade.
