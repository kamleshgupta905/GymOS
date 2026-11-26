# GymOS Phase 2 Disposable Local PostgreSQL 16 Validation & Rollback Script (Windows)
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$PgUser = if ($env:PGUSER) { $env:PGUSER } else { "fitness360" }
$PgPass = if ($env:PGPASSWORD) { $env:PGPASSWORD } else { "fitness360" }
$PgHost = "localhost"
$PgPort = "5432"
$TestDb = "gymos_phase2_test"
$VerifyDb = "gymos_phase2_rollback_verify"
$BackupFile = Join-Path $env:TEMP "gymos_pre_phase2_backup.dump"
$SnapshotFile = Join-Path $env:TEMP "gymos_pre_phase2_snapshot.json"

if (Get-Command docker -ErrorAction SilentlyContinue) {
  Write-Host "Starting disposable postgres:16-alpine container via docker compose..."
  docker compose up -d postgres
  for ($i = 0; $i -lt 20; $i++) {
    docker exec fitness360-pg pg_isready -U $PgUser | Out-Null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 2
  }
}

function Invoke-PgSql([string]$Db, [string]$Sql) {
  if (Get-Command psql -ErrorAction SilentlyContinue) {
    $env:PGPASSWORD = $PgPass
    psql -h $PgHost -p $PgPort -U $PgUser -d $Db -v ON_ERROR_STOP=1 -c $Sql
  } else {
    docker exec -e PGPASSWORD=$PgPass fitness360-pg psql -U $PgUser -d $Db -v ON_ERROR_STOP=1 -c $Sql
  }
}

Write-Host "1. Creating disposable test DBs..."
Invoke-PgSql "postgres" "DROP DATABASE IF EXISTS $TestDb;"
Invoke-PgSql "postgres" "CREATE DATABASE $TestDb;"
Invoke-PgSql "postgres" "DROP DATABASE IF EXISTS $VerifyDb;"
Invoke-PgSql "postgres" "CREATE DATABASE $VerifyDb;"

$env:DATABASE_URL = "postgresql://${PgUser}:${PgPass}@${PgHost}:${PgPort}/${TestDb}"
$env:DIRECT_DATABASE_URL = $env:DATABASE_URL

Write-Host "2. Applying pre-Phase-2 baseline migrations, recording in _prisma_migrations & seeding legacy customer data..."
Get-ChildItem "prisma\migrations" -Directory | Where-Object { $_.Name -notmatch '^20261126' } | Sort-Object Name | ForEach-Object {
  $sql = Join-Path $_.FullName "migration.sql"
  if (Get-Command psql -ErrorAction SilentlyContinue) {
    $env:PGPASSWORD = $PgPass
    psql -h $PgHost -p $PgPort -U $PgUser -d $TestDb -v ON_ERROR_STOP=1 -f $sql
  } else {
    Get-Content $sql -Raw | docker exec -i -e PGPASSWORD=$PgPass fitness360-pg psql -U $PgUser -d $TestDb -v ON_ERROR_STOP=1
  }
  npx prisma migrate resolve --applied $_.Name
}
node scripts/verify-legacy-data-preservation.mjs seed-legacy
node scripts/verify-legacy-data-preservation.mjs snapshot $SnapshotFile

Write-Host "3. Taking pg_dump backup prior to Phase 2 migrations..."
if (Get-Command pg_dump -ErrorAction SilentlyContinue) {
  $env:PGPASSWORD = $PgPass
  pg_dump -h $PgHost -p $PgPort -U $PgUser -d $TestDb --format=custom --no-owner --no-privileges -f $BackupFile
  pg_restore --list $BackupFile | Select-Object -First 20
} else {
  docker exec -e PGPASSWORD=$PgPass fitness360-pg pg_dump -U $PgUser -d $TestDb --format=custom --no-owner --no-privileges -f /tmp/pre_phase2.dump
  docker exec fitness360-pg pg_restore --list /tmp/pre_phase2.dump | Select-Object -First 20
}

Write-Host "4. Applying Phase 2 migrations & GymOS catalog seed..."
npx prisma migrate deploy
npm run db:seed:gymos

Write-Host "5. Verifying legacy counts, relationships & backfills post-migration..."
node scripts/verify-legacy-data-preservation.mjs verify-post $SnapshotFile

Write-Host "6. Verifying demo gym seed & running live PostgreSQL validation assertions (Steps 2-5 + Super Admin auth)..."
npm run db:seed-demo-gym
npm run db:validate:phase2

Write-Host "7. Testing documented pg_restore rollback on disposable verify DB..."
if (Get-Command pg_restore -ErrorAction SilentlyContinue) {
  $env:PGPASSWORD = $PgPass
  pg_restore -h $PgHost -p $PgPort -U $PgUser -d $VerifyDb --no-owner --no-privileges $BackupFile
} else {
  docker exec -e PGPASSWORD=$PgPass fitness360-pg pg_restore -U $PgUser -d $VerifyDb --no-owner --no-privileges /tmp/pre_phase2.dump
}
$env:DATABASE_URL = "postgresql://${PgUser}:${PgPass}@${PgHost}:${PgPort}/${VerifyDb}"
$env:DIRECT_DATABASE_URL = $env:DATABASE_URL
node scripts/verify-legacy-data-preservation.mjs verify-rollback $SnapshotFile

Write-Host "SUCCESS: Phase 2 local PostgreSQL migration, legacy preservation, service auth, and rollback gates passed."
