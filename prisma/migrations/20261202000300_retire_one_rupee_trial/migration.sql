-- Stop new sales; preserve subscriptions, payments and audit history.
UPDATE "SaasPlan" SET "isActive" = false, "updatedAt" = NOW()
WHERE "slug" = 'trial-pass-48h' OR "priceInr" <= 1;
