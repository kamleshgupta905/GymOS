# Shared messaging worker

Selected Region **ap-southeast-2**, AWS CLI profile **gymos**. The Agent Toolkit and AWS MCP setup is complete. Keep credentials outside source control. This project uses the new AWS experience; its Free plan and credits were checked before provisioning. No plan upgrade was performed.

The user authorized AWS use, production migrations/deployment, and normal-number QR linking after accepting restriction/ban risk. Every gym owner must also accept the risk in the app. Baileys 7.0.0 is pinned; it is not an official WhatsApp integration and provider changes can break compatibility.

## Architecture

Vercel handles owner authentication, billing, consent and queue creation. PostgreSQL is authoritative for trial/paid entitlements, quotas, leases and encrypted linked-device credentials. One shared t4g.micro runs the persistent sockets and dispatcher. Payment and QR linking never create per-customer servers. Active 48-hour free trials and paid plans over ₹1 may connect and send. Expired trials, expired subscriptions, legacy free accounts and demo accounts cannot. Checks run at enqueue, claim and immediately before dispatch.

The existing YouPI payment instance could not be safely assessed through SSM; it was left unchanged. The separate messaging worker has encrypted 8 GiB gp3, IMDSv2, standard CPU credits and no inbound security-group rules. No SSH, load balancer, NAT gateway or public worker API is exposed. Health is loopback port 3100. systemd restarts failed workers and caps memory. A watchdog exits after three minutes without a successful database tick.

`infra/aws/worker.cloudformation.json` is the authoritative infrastructure. It provisions compute, SSM service access and a private versioned S3 artifact bucket. Its runtime role reads one SSM parameter and only the release prefix, alongside standard SSM management permissions. The application runs as `gymos`, whose access to instance metadata is blocked by a root-owned firewall rule; root loads configuration before starting it. The standard SecureString parameter `/gymos/production/messaging` uses AWS managed encryption and contains only the dedicated runtime database URL and AES key. No secrets enter source bundles, user data or command output.

`scripts/provision-worker-database.mjs` runs through the existing production release gate when its secure password setting exists. It creates a dedicated non-administrator role and grants only runtime tables and necessary account/member columns. It cannot read member profiles or member credentials, create tenants, or delete accounts. The same encryption key is securely configured on Vercel. Never rotate it without re-encrypting existing sessions.

Session credentials and Signal keys use AES-256-GCM. Keys are stored individually in SQL, fenced by socket-owner lease and session generation. QR data is encrypted with a short expiry and returned only through the authorized no-store gym endpoint. An actual socket open event and live lease are required before showing Connected. Explicit final-branch disconnect clears stored credentials and requests linked-device logout. Shared branches retain the number until all disconnect. A paused branch retains its session.

## Release and rollback

1. Merge reviewed app/schema changes through CI. The production build applies only explicitly approved migrations, preserving old foreign keys and payment history, and provisions scoped runtime grants.
2. Bundle the worker with `npm run worker:build`. Package `dist/worker.mjs`, pinned `worker/package.json` and lockfile as root package files, `prisma/schema.prisma`, and `infra/aws/load-worker-env.sh` into an immutable tarball. No node_modules or environment files belong in it.
3. Upload under the private S3 `releases/` prefix and record SHA-256. Execute the reviewed `infra/aws/install-worker-source.sh BUCKET KEY SHA256 CONFIG_PARAMETER_ARN` through SSM. Installation verifies the hash and archive paths, installs dependencies and generates Prisma on the actual Arm64 platform before switching systemd.
4. Verify native package loading, scoped database connectivity, loopback health, heartbeat, non-root execution and denied metadata access. Test QR generation without pairing a real number; pairing and a consented delivery require the owner's phone.
5. For rollback, install the previous immutable bundle. Keep additive schema and queue history. Never automatically requeue UNKNOWN sends: a crash or timeout can occur after provider acceptance.

The dispatcher reserves a conservative maximum of 45 attempts per gym and shared sender per IST day, with at least 30 seconds between attempts. Limits are not a guarantee against WhatsApp restrictions. No contact or chat-history import is performed. Old global/browser-session paths remain disabled; use Dashboard → WhatsApp for the linked-device flow.

Local checks cover queue concurrency, tenant boundaries, paid/trial/₹1/expired entitlements, restart persistence, key encryption and stale session fencing. Worker health and UI availability do not prove a message was delivered. See `OPERATING_COSTS.md` for ongoing costs. CloudTrail Event history covers management operations, but no additional long-term trail or paid alerting was added; operational logs are bounded local journal entries and the database heartbeat.

## Database API boundary

Production verification found Supabase default grants on private application tables. The private-table migration revokes table and column privileges from PUBLIC, anon and authenticated for the 88 Prisma models and migration history, and removes those future table defaults for the migration owner. All application reads/writes use server-side Prisma with tenant guards; Supabase storage/auth schemas and the trusted service role are unaffected. The messaging worker retains its explicit scoped grants. Never restore public grants to work around an application authorization error.
