# GymOS Member

Member entry point: `/member`. Owners issue a one-use activation/reset link from the member detail header after verifying identity. The link expires after one hour; privately share it together with the gym ID and exact registered phone. The token stays in a URL fragment, is removed from browser history after loading, and is never stored in plaintext in PostgreSQL. After setting a 12+ character password, the member signs in independently of owner NextAuth.

Implemented views: membership status/days, signed attendance QR, recent attendance, payments/pending bill balance, private PDF receipts, assigned workout/diet summaries, class booking/cancellation, notification inbox and opt-out controls. Account-specific details require network access. Logout revokes all devices. Archived members lose access on the next request.

Android: browser menu → Install app. iOS: Safari → Share → Add to Home Screen. Dedicated manifest `/member.webmanifest` has id/start URL/scope `/member`; separate worker `/member-sw.js`. Both reuse current GymOS icon assets. Full bespoke member icon design and all supported physical-device checks remain open.

Generate VAPID keys once with the Web Push library; configure NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT. Members explicitly request push in the inbox. Unsupported/denied/offline devices keep the in-app inbox. Expired endpoints are removed on provider 404/410. Browser push has no per-message vendor fee, but hosting/network costs still apply.

No production OTP code delivery exists; production OTP requests fail closed. Staff-verified reset links provide the current recovery path. Exercise-detail UX, progress entry, member profile editing, category-level notification preferences, waitlists and scheduled reminder automation still require completion/acceptance.
