-- Enforce 48-hour free trial limits (1 gym location, up to 10 members)
-- and add 1-year (365-day) commercial billing plans to catalog.

UPDATE "SaasPlan"
SET
  "name" = 'Free Trial (48 Hours)',
  "description" = 'Internal 48-hour trial plan (1 location, up to 10 members; not displayed in public pricing catalog)',
  "maxMembers" = 10,
  "maxLocations" = 1,
  "features" = '["1 Gym Location","Up to 10 Members","QR Attendance & Receipts","Full Audit Logs","WhatsApp QR connection"]'::jsonb,
  "updatedAt" = NOW()
WHERE "slug" = 'trial-pro-48h';

UPDATE "SaasPlan"
SET
  "maxMembers" = 10,
  "maxLocations" = 1,
  "updatedAt" = NOW()
WHERE "slug" = 'trial-pass-48h';

INSERT INTO "SaasPlan" (
  "id",
  "slug",
  "name",
  "description",
  "priceInr",
  "billingCycleDays",
  "maxMembers",
  "maxLocations",
  "features",
  "isActive",
  "sortOrder",
  "createdAt",
  "updatedAt"
)
VALUES
  (
    'a1b2c3d4-0001-4000-8000-000000000004'::uuid,
    'starter-yearly',
    'Starter Yearly',
    'Single gym branch up to 150 active members — 1 year (2 months free)',
    9990,
    365,
    150,
    1,
    '["Members & Plans","QR Attendance","Bills & Receipts","In-App & Android Push","WhatsApp QR connection"]'::jsonb,
    true,
    4,
    NOW(),
    NOW()
  ),
  (
    'a1b2c3d4-0001-4000-8000-000000000005'::uuid,
    'growth-yearly',
    'Growth Yearly',
    'Single gym branch up to 500 active members — 1 year (2 months free)',
    19990,
    365,
    500,
    1,
    '["Everything in Starter","Trainer Commissions","Workouts & Diets","Analytics"]'::jsonb,
    true,
    5,
    NOW(),
    NOW()
  ),
  (
    'a1b2c3d4-0001-4000-8000-000000000006'::uuid,
    'pro-yearly',
    'Pro Multi-Branch Yearly',
    'Up to 5 gym branches with unlimited members — 1 year (2 months free)',
    34990,
    365,
    NULL,
    5,
    '["Multi-Branch","Unlimited Members","Priority Support","Full Audit Logs"]'::jsonb,
    true,
    6,
    NOW(),
    NOW()
  )
ON CONFLICT ("slug") DO UPDATE SET
  "name" = EXCLUDED."name",
  "description" = EXCLUDED."description",
  "priceInr" = EXCLUDED."priceInr",
  "billingCycleDays" = EXCLUDED."billingCycleDays",
  "maxMembers" = EXCLUDED."maxMembers",
  "maxLocations" = EXCLUDED."maxLocations",
  "features" = EXCLUDED."features",
  "isActive" = EXCLUDED."isActive",
  "sortOrder" = EXCLUDED."sortOrder",
  "updatedAt" = NOW();
