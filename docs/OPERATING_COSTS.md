# Operating costs

User preference: minimum necessary AWS spend. No chargeable AWS resource was created in this run.

Read-only AWS project inspection on 2 December 2026: Free plan ACTIVE, approximately USD 97.23 credits remaining, displayed plan expiration 26 May 2027. This is a session snapshot, not guaranteed ongoing eligibility. Confirm current balance/spend limits in AWS Settings before launch. Never upgrade to Paid automatically.

## Small shared-worker estimate

AWS Pricing API returned Sydney Linux shared t4g.nano **USD 0.0053/hour** and standard gp3 **USD 0.096/GiB-month**. At 730 hours/month:

| Item | Estimated USD/month |
| --- | ---: |
| t4g.nano compute | 3.87 |
| One public IPv4 at published USD 0.005/hour | 3.65 |
| 8 GiB gp3 | 0.77 |
| One Secrets Manager secret | about 0.40 plus API calls |
| Small ECR/log/transfer usage | workload dependent |
| Planning range | **about 9–11**, before tax, FX and usage overages |

Nano is a low-volume starting candidate, not a capacity guarantee. Load-test the Arm64 image, available RAM, Node worker and PostgreSQL latency. A micro instance raises compute cost; reprice before choosing it. Standard CPU credits avoid surprise unlimited-credit charges but can throttle sustained workloads. No NAT gateway, load balancer, per-gym instance or paid detailed monitoring is included.

Main Vercel and existing PostgreSQL/storage charges remain separate. Official Meta template messaging is separately priced; free manual Click-to-Chat and Web Push do not remove hosting costs. Traffic and database polling can still consume paid capacity. Idle worker polling backs off to 15 seconds.

Credit expiration or a spend limit can pause the project. Do not treat credits as permanent free hosting. Production deployment requires an approved budget and explicit cloud provisioning approval.

Sources: [AWS EC2 pricing](https://aws.amazon.com/ec2/pricing/on-demand/), [EBS pricing](https://aws.amazon.com/ebs/pricing/), [VPC public IPv4 pricing](https://aws.amazon.com/vpc/pricing/), [Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/).
