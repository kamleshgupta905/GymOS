#!/usr/bin/env bash
set -euo pipefail
umask 077
# Only root's configuration loader/SSM agent may obtain the instance role credentials.
worker_uid=$(id -u gymos)
/usr/sbin/iptables -C OUTPUT -d 169.254.169.254/32 -m owner --uid-owner "$worker_uid" -j REJECT 2>/dev/null ||
  /usr/sbin/iptables -A OUTPUT -d 169.254.169.254/32 -m owner --uid-owner "$worker_uid" -j REJECT
install -d -m 700 /run/gymos
aws ssm get-parameter --region ap-southeast-2 --name "$1" --with-decryption --query Parameter.Value --output text |
  python3 -c 'import json,sys
config=json.load(sys.stdin)
allowed={"DATABASE_URL","WHATSAPP_ENCRYPTION_KEY","NEXT_PUBLIC_VAPID_PUBLIC_KEY","VAPID_PRIVATE_KEY","VAPID_SUBJECT"}
assert {"DATABASE_URL","WHATSAPP_ENCRYPTION_KEY"}.issubset(config)
with open("/run/gymos/worker.env","w") as f:
 for key,value in config.items():
  assert key in allowed and isinstance(value,str) and not any(c in value for c in "\n\r\x00")
  f.write(key+"=\""+value.replace("\\","\\\\").replace("\"","\\\"")+"\"\n")'
