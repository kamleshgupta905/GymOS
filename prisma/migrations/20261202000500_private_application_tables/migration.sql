-- All application data goes through authenticated, tenant-scoped Next.js handlers.
-- Supabase storage/auth schemas and the trusted service role are unaffected.
DO $private_tables$
DECLARE
  application_table RECORD;
  api_role TEXT;
  column_names TEXT;
BEGIN
  FOR application_table IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND c.relname = ANY(ARRAY['_prisma_migrations', 'Account', 'AccountMembership', 'RbacRolePermission', 'OAuthClient', 'OAuthAccessToken', 'Gym', 'CustomEntityDefinition', 'CustomEntityRecord', 'CustomAnalyticsDefinition', 'Service', 'GymFact', 'Achievement', 'Attendance', 'FreeTrialVisit', 'Bill', 'Challenge', 'ChallengeParticipant', 'Expense', 'Member', 'Membership', 'Payment', 'InvoiceTransaction', 'Plan', 'Reminder', 'Salary', 'Setting', 'OverdueTracking', 'JobExecution', 'TrainerClient', 'TrainerCommission', 'User', 'UserAuthProvider', 'AuditLog', 'Workout', 'WorkoutExercise', 'ExpectedPayment', 'MessageLog', 'AttendanceUpload', 'ChurnPrediction', 'ReminderLog', 'ReminderTemplate', 'ReceiptTemplate', 'WhatsAppSendLog', 'CommunicationEvent', 'Opportunity', 'GymClass', 'ClassBooking', 'GymMarketplaceInstall', 'PaymentCheckoutLink', 'Goal', 'Approval', 'Offer', 'Product', 'OrderLine', 'SupplementGstInvoice', 'SupplementGstInvoiceLine', 'DietPlanAssignment', 'WhatsAppTemplate', 'WhatsAppCampaign', 'MemberOtpChallenge', 'Lead', 'LeadFollowUp', 'PasswordResetToken', 'StaffNotification', 'AdminTask', 'DailyStats', 'ErrorLog', 'OutboxEvent', 'SaasPlan', 'SaasSubscription', 'SaasUpiPayment', 'SupportTicket', 'RateLimitBucket', 'FcmDeviceToken', 'SaasPaymentOrder', 'SaasPaymentOrderEvent', 'PaymentTransaction', 'MemberIdentity', 'StaffBranchAssignment', 'WhatsAppSender', 'WhatsAppConnection', 'MemberMessagingConsent', 'OutboundWhatsAppMessage', 'WhatsAppDailyQuota', 'WorkerHeartbeat', 'MemberPushDevice', 'MemberNotification', 'WhatsAppAuthKey']::text[])
  LOOP
    SELECT string_agg(quote_ident(column_name), ', ') INTO column_names
      FROM information_schema.columns WHERE table_schema = 'public' AND table_name = application_table.relname;
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', application_table.relname);
    EXECUTE format('REVOKE SELECT (%s), INSERT (%s), UPDATE (%s), REFERENCES (%s) ON TABLE public.%I FROM PUBLIC', column_names, column_names, column_names, column_names, application_table.relname);
    FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %I', application_table.relname, api_role);
      EXECUTE format('REVOKE SELECT (%s), INSERT (%s), UPDATE (%s), REFERENCES (%s) ON TABLE public.%I FROM %I', column_names, column_names, column_names, column_names, application_table.relname, api_role);
    END LOOP;
  END LOOP;
  -- Future Prisma migrations use this same owner. New tables must also stay private by default.
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
  FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', api_role);
  END LOOP;
END
$private_tables$;
