# Deployment

Main app remains on Vercel. Do not create a duplicate deployment or change database infrastructure. Configure secrets in the existing Vercel project, stage the additive migrations on a staging database, deploy the implementation branch to a private preview and run authenticated acceptance tests before promoting.

Local verification: `npm ci`, `prisma generate`, `prisma validate`, `npm run lint`, `npm run typecheck`, `npm run typecheck:scripts`, `npm run test:ci -- --runInBand`, `npm run build`. Run the PostgreSQL worker suite against an explicitly disposable database.

The CI workflow also builds the production app and worker, applies migrations to PostgreSQL 16 and checks critical production dependency advisories. Production browser tests use ephemeral local TLS through `scripts/start-e2e-server.mjs`; production HTTPS environment validation remains enforced.

No live Vercel deployment has been created in this run. No production URL can be asserted. The owner path is `/dashboard`, member path `/member`, communications `/dashboard/communications`, super admin `/super-admin` on the eventual verified deployment host.

AWS worker deployment requires the separately reviewed monthly cost, existing DB access, encryption/VAPID keys and approved Meta configuration. See AWS_WORKER_SETUP.md. Do not activate paid Meta sends by default.
