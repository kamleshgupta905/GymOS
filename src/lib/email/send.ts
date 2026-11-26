/**
 * Modified for GymOS Phase 1: Outbound email (Resend/SMTP) is disabled.
 * Password recovery and receipts use email-free in-app / printable flows.
 */
import { createLogger } from "@/lib/logger";

const logger = createLogger("email-disabled");

export interface SendEmailInput {
  to?: string;
  subject: string;
  text: string;
  html?: string;
}

export async function sendTransactionalEmail(input: SendEmailInput): Promise<void> {
  logger.warn("Blocked outbound email attempt (email is disabled in GymOS)", {
    subject: input.subject,
  });
}

export async function sendPaymentReceiptEmail(_params: {
  to: string;
  memberName: string;
  amount: number;
  paymentDate: string;
  gymName: string;
}): Promise<void> {
  logger.warn("Blocked payment receipt email (email is disabled in GymOS)");
}
