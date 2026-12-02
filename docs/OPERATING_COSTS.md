# Operating costs

User preference: minimum necessary AWS spend. No new chargeable AWS resource was created in this run.

Read-only AWS inspection on 2 December 2026 found an existing running **GymOS-YouPI t3.small payment server** in ap-southeast-2. **First evaluate safe reuse rather than adding another instance.** This could avoid a second compute, disk and public IPv4 charge. Existing host charges remain; incremental logs, secret storage, transfer and CPU-credit usage are workload-dependent. No spare-memory or process-isolation claim is made: Systems Manager returned no managed-node entry and no live commands/changes were made. Do not modify or load a payment server until diagnostic access, resource limits and isolation are reviewed.

The project Free plan was ACTIVE, with approximately USD 97.23 credits remaining and displayed expiration 26 May 2027. This is a snapshot. Confirm current balance/spend controls in AWS Settings before deployment; do not automatically upgrade to Paid.

## Separate-instance fallback

The actual Free Tier eligible instance-type response includes t4g.micro and t4g.small, **not t4g.nano**. The earlier nano planning figure is superseded. A standalone fallback now defaults to **t4g.micro** rather than choosing an unsupported nano solely for its lower list price.

AWS Price List API returned Sydney Linux shared prices. Calculations were performed with Decimal in a script, using 730 hours/month:

| Item | Estimated USD/month |
| --- | ---: |
| t4g.micro at USD 0.0106/hour | 7.738 |
| One public IPv4 at USD 0.005/hour | 3.650 |
| 8 GiB gp3 at USD 0.096/GiB-month | 0.768 |
| One Secrets Manager secret | about 0.400 plus API calls |
| Base subtotal | **12.556** |
| Small ECR/CloudWatch/transfer usage | workload dependent |
| Planning range before credits, tax and overages | **about 13–15** |

A t9g.micro quote was higher for this workload (USD 0.01314/hour), so a newer generation was not selected automatically. No NAT gateway, load balancer, per-gym instance, unlimited CPU-credit billing or paid detailed monitoring is included. Logs have seven-day retention; idle worker polling backs off.

## Temporary offer and credit caution

AWS currently advertises a t4g.small trial up to 750 hours/month through **31 December 2026**. Confirm the project's remaining offer eligibility before using it. Do not build a recurring budget on a temporary promotion: normal t4g.small compute at USD 0.0212/hour was quoted at USD 15.476/month, with base compute/IPv4/disk/secret total USD 20.294 before other usage. Do not automatically choose that instance beyond the offer or silently resize/upgrade a project.

Credits can offset eligible usage until their balance or time limit ends; they do not make hosting permanently free. Main Vercel/PostgreSQL and Meta template charges remain separate. Manual Click-to-Chat and Web Push do not remove hosting costs. Any new instance or live-host deployment still requires the reviewed operational plan and explicit approval.

Sources: [EC2 Free Tier eligibility](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html), [current Graviton trial](https://aws.amazon.com/pm/ec2-graviton/), [EC2 pricing](https://aws.amazon.com/ec2/pricing/on-demand/), [EBS pricing](https://aws.amazon.com/ebs/pricing/), [VPC public IPv4 pricing](https://aws.amazon.com/vpc/pricing/), [Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/).
