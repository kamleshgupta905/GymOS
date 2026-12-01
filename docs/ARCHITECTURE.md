# Architecture

Retain the Next.js modular monolith, NextAuth owner sessions, PostgreSQL/Prisma and existing SaaS entitlement engine. Vercel serves the owner dashboard, super admin and `/member`. No database provider was changed.

Members authenticate independently: owner verifies identity and issues an hour-long, hashed single-use activation/reset token. A signed HttpOnly cookie contains member/gym/revocation version; every member data handler rechecks the database identity and archive state. Logout revokes all versions and removes push subscriptions. Member routes bypass the owner JWT middleware but enforce their own authentication.

The separate `/member.webmanifest` and `/member-sw.js` identify GymOS Member. Service workers cache only a public offline fallback. APIs, QR codes, receipts and authenticated pages never enter CacheStorage. Member records revalidate every minute; communication status polls every 15 seconds. This is polling synchronization, not verified event streaming.

A shared persistent Node worker claims PostgreSQL messages, reserves both gym and sending-account daily quota, dispatches approved Meta templates and records submitted/uncertain outcomes. PostgreSQL sender row locks, leases, unique idempotency keys and a quota CHECK constraint coordinate concurrent workers. Failed worker leases become UNKNOWN; they are never blindly replayed. The worker backs off to 15 seconds when idle to limit database polling costs.

Official API credentials are AES-256-GCM encrypted in the database. The key is supplied separately through secure runtime configuration. Click-to-Chat does not perform an automated send. Experimental linked-device QR remains unavailable pending compatibility/terms review; no unofficial account sessions are created.
