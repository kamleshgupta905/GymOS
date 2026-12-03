# UPI verification phone recovery

The gateway can return HTTP 200 on `/health` while refusing new UPI sessions with HTTP 503 / `OBSERVERS_UNHEALTHY`. Process uptime does not prove that bank payment verification is connected.

Billing checks the configured merchant's `/api/v1/checkout/server-health`. A real SMS observer heartbeat is required. Gmail alone and simulated green status do not enable checkout. While unavailable, billing pauses payment buttons and polls for recovery; existing orders keep their normal verification flow. An observer-offline response must never trigger manual checkout as an automatic fallback.

## Connect the receiving Android phone

1. Sign in as an existing **Platform Super Admin** and open `/super-admin?tab=payments` → **Connect the payment verification phone**. Tenant owners cannot access this setup.
2. Acknowledge that the receiving phone will send bank payment notifications to the platform's configured payment gateway. Use the phone receiving SMS for that account.
3. Select **Show phone pairing QR**. This uses the server's existing `YOUPI_ADMIN_TOKEN`; no administrator token appears in the browser or chat. The private QR does contain phone enrollment material: do not share it or capture it in support logs.
4. On Android, install YouPI Observer from the setup link, allow its SMS/notification permissions, and allow background operation. Scan the QR inside the observer app. The APK served by the gateway was checked against upstream on 2026-12-03: SHA-256 `959218223e75da4784744c16afaf7bc121cff377dff04f041875237042f51601`.
5. Keep the phone connected. Select **Check connection**. Billing automatically resumes once the gateway reports a fresh real SMS heartbeat.

The QR view closes after ten minutes. The upstream enrollment credential is reusable; hiding the view does not rotate or revoke that credential. Rotate it on the gateway if enrollment material has been exposed. Do not disable the observer health gate, forge heartbeats, or use test observations to enable live payments.

If setup returns 503, check the gateway administrator token, the configured merchant, and the public HTTPS endpoint. Do not grant a tenant owner Super Admin privileges just to connect a phone. Actual phone pairing and the first real bank-confirmed payment must be verified separately from automated tests.

For the platform owner's explicitly authorized administrator bootstrap, the production operator can set `GYMOS_PLATFORM_ADMIN_EMAIL` and `GYMOS_PROVISION_PLATFORM_ADMIN=1` for one reviewed release. The release only updates an exact, existing, active login without a pending required password change and writes an audit record. It creates no user and adds no runtime email allowlist. Remove both release variables immediately after success. Never use this operator action for an ordinary gym customer.

## QR disappears seconds after opening

The gateway checkout originally calculated its countdown by subtracting the browser's `Date.now()` from an absolute server expiry. It then called the gateway's `/expire` endpoint when that local countdown reached zero. That endpoint accepted an early request without checking the server deadline. A browser clock ahead of the server could therefore terminate a genuine five-minute session immediately. Check the session state and audit timestamps before attributing a particular report to clock skew.

`scripts/patch-youpi-countdown.mjs` is a narrow operator hotfix for the separately hosted gateway. It does not vendor the gateway or modify bank observations, credentials, session durations, payment amounts, status verification, or customer data.

1. Run `node --test scripts/test-youpi-countdown.mjs`.
2. On the gateway, identify the running checkout/API source directories and service manager. Confirm a current database backup and record running service versions before restarting anything.
3. Run `node patch-youpi-countdown.mjs GATEWAY_ROOT` for a dry run. It validates all three source files before making changes and refuses unfamiliar implementations.
4. Run the same command with `--apply`. It preserves file permissions and writes source backups with the original SHA-256 in their names. The replacement countdown uses the API's remaining seconds and monotonic `performance.now()`. Browser timer completion only reloads state. The expiry endpoint rejects an early expiry request using its own deadline, preserving terminal/processing statuses.
5. Check the patched JavaScript syntax, restart only the identified payment API/checkout services, and confirm public health plus SMS observer health. Keep rollback backups private on the gateway; do not publish its configuration or database.
6. Verify a new unpaid checkout remains active after three seconds and that an early `/expire` request cannot change it. Separately verify that the real server deadline still expires it. No payment is confirmed by these checks; actual bank-confirmed settlement needs its own test.

For rollback, restore the three matching `.gymos-before-SHA256` source backups and restart the same services. Do not reset paid or expired sessions to perform a retry.
