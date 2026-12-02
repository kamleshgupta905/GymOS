#!/usr/bin/env bash
# SSM deployment. Arguments identify a private immutable artifact; no secret values.
set -euo pipefail
if [[ $# != 4 || $(id -u) != 0 ]]; then echo 'Usage (root): BUCKET ARTIFACT_KEY SHA256 CONFIG_PARAMETER_ARN' >&2; exit 2; fi
worker_bucket=$1
worker_artifact=$2
worker_hash=$3
worker_config=$4
[[ "$worker_hash" =~ ^[a-f0-9]{64}$ ]] || exit 2
umask 077
install -d -m 700 /var/lib/gymos-deploy
aws s3 cp --region ap-southeast-2 "s3://$worker_bucket/$worker_artifact" /var/lib/gymos-deploy/worker.tar.gz --only-show-errors
printf '%s  %s\n' "$worker_hash" /var/lib/gymos-deploy/worker.tar.gz | sha256sum -c - >/dev/null
# Refuse path traversal and symlinks before extracting an approved source bundle.
python3 - <<'PY'
import tarfile
with tarfile.open('/var/lib/gymos-deploy/worker.tar.gz') as archive:
 for entry in archive.getmembers():
  assert not entry.name.startswith('/') and '..' not in entry.name.split('/') and not entry.issym() and not entry.islnk()
 archive.extractall('/var/lib/gymos-deploy/staging', filter='data')
PY
getent passwd gymos >/dev/null || useradd --system --home-dir /opt/gymos-worker --shell /sbin/nologin gymos
# Build in a new immutable directory, then drain and switch atomically.
worker_release="/opt/gymos-releases/$worker_hash"
install -d -o gymos -g gymos -m 750 "$worker_release"
cp -R /var/lib/gymos-deploy/staging/. "$worker_release/"
chown -R gymos:gymos "$worker_release"
runuser -u gymos -- env npm_config_cache=/tmp/gymos-npm-cache bash -c 'cd "$1"; npm ci --no-audit --no-fund; npx prisma generate; npm prune --omit=dev --no-audit --no-fund' _ "$worker_release" >/var/lib/gymos-deploy/install.log 2>&1
install -m 700 "$worker_release/load-worker-env.sh" /usr/local/sbin/gymos-load-env
cat > /etc/systemd/system/gymos-worker.service <<UNIT
[Unit]
Description=GymOS shared WhatsApp linked-device worker
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=300
StartLimitBurst=5
[Service]
Type=simple
User=gymos
Group=gymos
WorkingDirectory=$worker_release
Environment=NODE_ENV=production
Environment=NODE_OPTIONS=--max-old-space-size=384
EnvironmentFile=-/run/gymos/worker.env
ExecStartPre=+/usr/local/sbin/gymos-load-env $worker_config
ExecStart=/usr/local/bin/node dist/worker.mjs
Restart=always
RestartSec=10
TimeoutStopSec=120
MemoryMax=640M
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=-/run/gymos
ProtectHome=true
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
UMask=0077
[Install]
WantedBy=multi-user.target
UNIT
# EnvironmentFile is required at service start; create it before systemd loads it.
/usr/local/sbin/gymos-load-env "$worker_config"
systemctl daemon-reload
systemctl enable gymos-worker >/dev/null
systemctl restart gymos-worker
rm -rf /var/lib/gymos-deploy/staging /var/lib/gymos-deploy/worker.tar.gz /tmp/gymos-npm-cache
printf '%s\n' 'Worker installed. Check local health and database heartbeat.'
