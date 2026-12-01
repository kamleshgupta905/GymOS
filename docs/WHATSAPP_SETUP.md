# WhatsApp setup

Open `/dashboard/communications` as an owner/admin. Manual Click-to-Chat is free and always reviewed in WhatsApp before the operator sends. It is not counted as an automated delivery or reported as sent by GymOS.

For official API automation, configure the Meta phone number ID and token, explicitly approve provider charges, and configure approved Meta templates. The token is encrypted; set the same WHATSAPP_ENCRYPTION_KEY in Vercel and the worker. Set a supported META_GRAPH_API_VERSION. Do not use a globally shared environment token for multiple unrelated businesses.

Record verifiable member consent; promotions require appropriate explicit opt-in. Members can opt out in the member inbox. The worker rechecks consent and campaign state at claim time. A message already submitted to the provider cannot be recalled.

Select an approved template, supply its exact body parameters, schedule and expiry, then confirm the queue operation. Reusing the same idempotency key returns the original job. Campaign drafts now materialize consent-filtered queue records transactionally; templates requiring parameters need an explicit draft payload. Dynamic personalized campaign previews and broader campaign editing remain acceptance work.

Hard maximum: 45 automated attempts per gym per calendar day in its configured timezone (currently default Asia/Kolkata), plus 45 per shared sending identity per IST day. Reservations precede dispatch and are not refunded on failure or uncertainty. Attempts for one sender are at least 30 seconds apart. Pending messages wait for new-day capacity until their expiry. Cancel affects unclaimed pending jobs; pause/disconnect blocks new claims. Sender rate-limit/auth restrictions pause dispatch.

SUBMITTED means accepted by the provider; it does not prove SENT or DELIVERED. Signed Meta delivery-webhook reconciliation is not implemented in this change; do not claim confirmed delivery. No real test recipients were authorized, so all message acceptance tests used a mock provider.

Experimental linked-device QR is unavailable and disabled. No Baileys session, unofficial client, enforcement evasion or gateway APK is installed. Compatibility, terms and owner risk acknowledgment are prerequisites for any later experimental implementation.

Official references: [Meta service-message/template constraints](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), [Meta opt-in](https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in).
