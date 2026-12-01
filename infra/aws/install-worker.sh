#!/usr/bin/env bash
# Run on the approved EC2 instance through SSM. No secret values in arguments.
set -euo pipefail
if [[ $# != 3 ]]; then echo 'Usage: install-worker.sh SECRET_ARN IMMUTABLE_ECR_IMAGE_DIGEST LOG_GROUP_NAME' >&2; exit 2; fi
worker_secret_arn=$1
worker_image=$2
worker_log_group=$3
if [[ ! "$worker_image" =~ ^[0-9]{12}\.dkr\.ecr\.ap-southeast-2\.amazonaws\.com/[a-zA-Z0-9/_-]+@sha256:[a-f0-9]{64}$ ]]; then echo 'Expected a pinned ECR image in ap-southeast-2' >&2; exit 2; fi
if [[ $(id -u) != 0 ]]; then echo 'Run through the privileged SSM deployment role' >&2; exit 2; fi
umask 077
install -d -m 700 /run/gymos
# Secrets Manager contains a JSON SecretString with a workerEnv string. Never print it.
aws secretsmanager get-secret-value --region ap-southeast-2 --secret-id "$worker_secret_arn" --query SecretString --output text |
  python3 -c 'import json,sys; value=json.load(sys.stdin)["workerEnv"]; open("/run/gymos/worker.env","w").write(value)'
worker_registry=${worker_image%%/*}
aws ecr get-login-password --region ap-southeast-2 | docker login --username AWS --password-stdin "$worker_registry" >/dev/null
docker pull "$worker_image" >/dev/null
# Drain old process before replacing; unconfirmed attempts recover as UNKNOWN.
if docker inspect gymos-worker >/dev/null 2>&1; then docker stop --time 180 gymos-worker >/dev/null; docker rm gymos-worker >/dev/null; fi
docker run -d --name gymos-worker --restart unless-stopped --init --read-only --tmpfs /tmp:size=32m,noexec,nosuid --cap-drop ALL --security-opt no-new-privileges:true --memory 384m --cpus 0.5 --log-driver=awslogs --log-opt awslogs-region=ap-southeast-2 --log-opt awslogs-group="$worker_log_group" --log-opt awslogs-stream=gymos-worker --log-opt awslogs-create-stream=true --log-opt awslogs-max-buffered-events=100 --env-file /run/gymos/worker.env "$worker_image" >/dev/null
docker logout "$worker_registry" >/dev/null
printf '%s\n' 'Worker started. Verify Docker health and database heartbeat before completing the deployment.'
