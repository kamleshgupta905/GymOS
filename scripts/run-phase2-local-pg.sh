#!/usr/bin/env bash
set -euo pipefail

PGUSER="${PGUSER:-postgres}"
PGPASSWORD="${PGPASSWORD:-postgres}"
PGHOST="${PGHOST:-localhost}"
PGPORT="${PGPORT:-5432}"
TEST_DB="gymos_phase2_test"
VERIFY_DB="gymos_phase2_rollback_verify"
BACKUP_FILE="/tmp/gymos_pre_phase2_backup.dump"
SNAPSHOT_FILE="/tmp/gymos_pre_phase2_snapshot.json"

export PGPASSWORD

psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $TEST_DB;"
psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $TEST_DB;"
psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $VERIFY_DB;"
psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $VERIFY_DB;"

export DATABASE_URL="postgresql://${PGUSER}:${PGPASSWORD}@${PGHOST}:${PGPORT}/${TEST_DB}"
export DIRECT_DATABASE_URL="$DATABASE_URL"

# 1. Apply pre-Phase-2 baseline migrations in order, record them in _prisma_migrations, & seed legacy fixture
for dir in $(LC_ALL=C printf '%s\n' prisma/migrations/*/ | sort); do
  name=$(basename "$dir")
  if [[ "$name" =~ ^([0-9]+)_ ]] && (( 10#${BASH_REMATCH[1]} >= 20261126000000 )); then
    continue
  fi
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "${dir}migration.sql"
  npx prisma migrate resolve --applied "$name"
done
node scripts/verify-legacy-data-preservation.mjs seed-legacy
node scripts/verify-legacy-data-preservation.mjs snapshot "$SNAPSHOT_FILE"

# 2. Take pg_dump backup before Phase 2 migrations
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges -f "$BACKUP_FILE"
pg_restore --list "$BACKUP_FILE" > "${BACKUP_FILE}.toc"
head -n 20 "${BACKUP_FILE}.toc"

# 3. Apply all 3 Phase 2 migrations via Prisma + seed GymOS catalog
npx prisma migrate deploy
npm run db:seed:gymos

# 4. Verify legacy counts, relationships, and backfills post-migration
node scripts/verify-legacy-data-preservation.mjs verify-post "$SNAPSHOT_FILE"

# 5. Verify default demo gym seeding & run live PostgreSQL validation assertions
npm run db:seed-demo-gym
npm run db:validate:phase2

# 6. Verify rollback restore into clean database
pg_restore -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$VERIFY_DB" --no-owner --no-privileges "$BACKUP_FILE"
DATABASE_URL="postgresql://${PGUSER}:${PGPASSWORD}@${PGHOST}:${PGPORT}/${VERIFY_DB}" \
DIRECT_DATABASE_URL="postgresql://${PGUSER}:${PGPASSWORD}@${PGHOST}:${PGPORT}/${VERIFY_DB}" \
  node scripts/verify-legacy-data-preservation.mjs verify-rollback "$SNAPSHOT_FILE"
