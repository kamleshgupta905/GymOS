# Troubleshooting

- **Member sign-in fails:** use the exact registered phone and correct gym UUID; ask staff to issue a new verified reset link. Check signing key length and identity version. Do not expose login/reset tokens in logs.
- **OTP unavailable:** production OTP delivery is deliberately unavailable. Use the implemented activation/password flow; do not claim an OTP was sent.
- **Offline:** service workers show a public connection prompt. No private account data is available from browser CacheStorage.
- **Queue not sending:** check connection and sender enabled flags, charge approval, consent, approved Meta template, expiry, SaaS status, daily quotas and heartbeat. A disconnected or restricted sender cannot dispatch.
- **UNKNOWN outcome:** reconcile manually with provider records; never replay blindly. Capacity remains consumed.
- **Worker fails decryption:** check the independent encryption key on both deployments; do not rotate it without a controlled re-encryption procedure.
- **Push denied/unsupported:** use the inbox. Check VAPID key pairing and contact URI; remove stale endpoints. Delivery is not guaranteed.
- **Production browser tests fail at boot:** use `scripts/start-e2e-server.mjs` for local TLS. Do not disable production HTTPS validation.
- **AWS access denied:** check project plan and spend status in AWS Settings, then service availability and temporary login expiry. Do not upgrade plans automatically.
- **Docker build runs out of disk in Cloud:** use CI/a machine with sufficient image-layer capacity. Do not alter managed Docker storage/security settings or delete unrelated volumes.
