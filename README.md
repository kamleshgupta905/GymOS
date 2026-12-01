# GymOS

Open-source gym management platform — **Next.js 16**, **Prisma**, **PostgreSQL**.

**Repository:** [GymOS](https://github.com/kamleshgupta905/GymOS) · [Upstream Fitness360](https://github.com/gymkhana-fitness-360/gymkhana) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## Features

- Member, membership, and payment management
- Attendance (including QR check-in)
- Dashboard analytics and billing
- Optional WhatsApp Business API reminders (Meta Cloud API)

See [CHANGELOG.md](CHANGELOG.md) and [GitHub Releases](https://github.com/gymkhana-fitness-360/gymkhana/releases) for version history. Feature parity: [docs/FEATURE_PARITY.md](docs/FEATURE_PARITY.md).

## Requirements

- Node.js **≥ 24**
- PostgreSQL (local or hosted)
- npm **≥ 10**

## Quick start

```bash
git clone https://github.com/kamleshgupta905/GymOS.git
cd GymOS
npm ci
npm run fitness360:init
npm run dev
```

Manual:

```bash
git clone https://github.com/kamleshgupta905/GymOS.git
cd GymOS
cp .env.example .env
docker compose up -d postgres
npm ci && npx prisma generate && npx prisma migrate deploy
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Environment

Copy `.env.example` → `.env`. Required: `DATABASE_URL`, `DIRECT_DATABASE_URL` (same as `DATABASE_URL` when no separate direct connection is needed), `NEXTAUTH_URL`, `NEXTAUTH_SECRET`. Optional: `CRON_SECRET` for `/api/cron/unified`. Database notes: [prisma/ENV.md](prisma/ENV.md).

## Deploy

```bash
npm run db:migrate:deploy
npm run vercel-build
```

Any Node host with PostgreSQL works (Vercel, Railway, self-hosted).

## Developer docs

| Doc | Purpose |
|-----|---------|
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to file issues and open PRs |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Local setup, conventions, CI |
| [docs/OPEN_CORE.md](docs/OPEN_CORE.md) | What is / isn't in this public repo |
| [docs/adr/](docs/adr/) | Architecture decision records |
| [gymkhana-skills](https://github.com/gymkhana-fitness-360/gymkhana-skills) | Agent dev skill — `npx skills add gymkhana-fitness-360/gymkhana-skills@dev -y` |
| [openapi/openapi.json](openapi/openapi.json) | HTTP API (`npm run openapi:generate`) |

## License

[Apache License 2.0](LICENSE)

## Production implementation review

See [implementation status](docs/IMPLEMENTATION_STATUS.md), [audit](docs/GYMOS_AUDIT.md), [member app setup](docs/MEMBER_APP_SETUP.md), [WhatsApp setup](docs/WHATSAPP_SETUP.md), and [AWS worker costs](docs/OPERATING_COSTS.md). The implementation branch adds a separate revocable member login/PWA, private receipts and inbox, durable consent-scoped WhatsApp queue, and a shared AWS worker deployment foundation. Production promotion remains gated on the documented open acceptance checks.

Worker: `npm run worker:build`; PostgreSQL integration tests: `GYMOS_DISPOSABLE_DB=1 npm run test:worker:pg` against a disposable database named `gymos_test`. Do not run seeds or test migrations on customer infrastructure.
