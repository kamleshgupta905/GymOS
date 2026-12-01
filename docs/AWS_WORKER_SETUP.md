# AWS worker setup

Selected Region: **ap-southeast-2**. AWS profile: **gymos**. Agent Toolkit uses us-east-1 for its service catalog only. The project uses the new AWS experience. AWS CLI installation, browser login, STS and remote skill catalog verification completed; 27 default skills and AWS MCP configuration were installed. Restart Codex to load them. The Codex auto-update hook requires trusting `/hooks` before it runs.

Standard `~/.aws/config`, `~/.aws/login/cache` and `~/.local/bin/aws` are linked to the verified writable workspace locations, and the shell PATH is configured. This Cloud session uses `/workspace/work/aws/config` and `/workspace/work/aws/login`; do not commit or copy credentials into source. MCP configuration points AWS_MCP_PROXY_PROFILES to gymos and these workspace paths. To use another project later, run `aws login --profile <name>`, add that profile to the space-separated AWS_MCP_PROXY_PROFILES value, and restart the AI tool.

## First choice: review existing capacity

Read-only inventory found an existing running GymOS-YouPI payment server (t3.small, x86_64) in the selected Region. Do not launch a duplicate worker instance before reviewing this host's available RAM, sustained CPU/credit balance, disk and container isolation. Reuse can avoid a second instance charge, but sharing a payment host is not approved without capacity and security verification. SSM returned no managed-node entry for this host; no SSH keys were requested and no commands or changes were made on it. Set up approved diagnostic access before evaluating reuse. Use the already health-tested x86 image when reusing x86 capacity; do not run an Arm64 image on that host.

## Standalone fallback (not provisioned)

`infra/aws/worker.cloudformation.json` defines one shared Free Tier eligible t4g.micro Arm64 EC2 worker, encrypted 8 GiB gp3 disk, IMDSv2, no inbound ports, SSM access, scoped secret/ECR pull permissions, standard CPU credits and no paid detailed monitoring. It is constrained to the selected Region. A public-subnet outbound address avoids an additional NAT gateway; the public IPv4 itself is chargeable. Do not open SSH or the worker health port. Snapshot database state rather than relying on disposable worker disks.

Before creating the stack, confirm project plan/service availability, actual credits, any temporary Graviton trial eligibility, and spending controls in AWS Settings, public subnet routing, AMI architecture, instance capacity and the cost estimate in OPERATING_COSTS.md. No stack/resource creation has been approved or performed here.

Build `docker build -f worker/Dockerfile -t gymos-worker:VERSION .`; test the image on Arm64 before deployment. Publish to an approved private ECR repository and pin its digest. Store JSON `{ "workerEnv": "DATABASE_URL=...\nWHATSAPP_ENCRYPTION_KEY=...\nMETA_GRAPH_API_VERSION=...\n..." }` in an existing scoped Secrets Manager secret. Use a dedicated least-privilege PostgreSQL role; restrict runtime privileges to the worker tables/necessary member, account, gym and subscription reads. Do not reuse a database superuser.

On Amazon Linux 2023, install Docker and the required AWS CLI/Python tools through SSM, enable Docker at boot, and run `infra/aws/install-worker.sh SECRET_ARN IMMUTABLE_ECR_IMAGE_DIGEST LOG_GROUP_NAME`. It retrieves secrets without printing them and starts the non-root read-only container. No application port is exposed. Health check is loopback port 3100; check Docker health plus WorkerHeartbeat and queue error codes. The template creates one scoped CloudWatch log group with seven-day retention; pass its output name to the installer. The local compose alternative bounds local logs. Set up an approved heartbeat alarm before production; no live alerting is claimed.

Graceful shutdown drains the in-flight attempt. A crash after submission produces UNKNOWN after lease expiry and requires operator reconciliation. For rollback, stop the current container, deploy the previous immutable digest, retain all DB records, and verify health. Do not automatically requeue UNKNOWN messages.

Local compiled worker health passed. Local Docker image verification was blocked by this Cloud computer's VFS disk capacity; GitHub CI successfully built the image and verified container health on its Linux runner. AWS deployment and Arm64 runtime acceptance remain pending.
