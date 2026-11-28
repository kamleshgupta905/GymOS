import type { PrismaClient } from "@prisma/client";
import { createLogger } from "@/lib/logger";

const logger = createLogger("saas-whatsapp-reminder");

function normalizeWhatsappNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

export async function sendSaasExpiryWhatsAppReminder(params: {
  prismaClient: PrismaClient;
  accountId: string;
  accountName?: string | null;
  expiredPlanName: string;
  was48HourPass: boolean;
  upgradePlanName?: string;
  upgradePriceInr?: number;
  upgradePlanSlug?: string;
}): Promise<{ sent: boolean; reason?: string }> {
  const baseUrl = (
    process.env.YOUPI_BASE_URL ||
    process.env.YOUPI_PG_LIVE_BASE_URL ||
    process.env.NEXT_PUBLIC_YOUPI_BASE_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const adminToken = (process.env.YOUPI_ADMIN_TOKEN || "").trim();

  if (!baseUrl || !adminToken) {
    return { sent: false, reason: "YOUPI_WHATSAPP_NOT_CONFIGURED" };
  }

  let ownerPhone: string | null = null;
  try {
    if (typeof params.prismaClient.accountMembership?.findFirst === "function") {
      const ownerMembership = await params.prismaClient.accountMembership.findFirst({
        where: { accountId: params.accountId, role: "OWNER", isActive: true },
        select: { User: { select: { contactNumber: true } } },
      });
      ownerPhone = normalizeWhatsappNumber(ownerMembership?.User?.contactNumber);
    }
    if (!ownerPhone && typeof params.prismaClient.gym?.findFirst === "function") {
      const gym = await params.prismaClient.gym.findFirst({
        where: { accountId: params.accountId },
        select: { phone: true },
      });
      ownerPhone = normalizeWhatsappNumber(gym?.phone);
    }
  } catch (err) {
    logger.warn("Failed resolving owner phone for WhatsApp reminder", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { sent: false, reason: "PHONE_LOOKUP_FAILED" };
  }

  if (!ownerPhone) {
    return { sent: false, reason: "OWNER_PHONE_MISSING" };
  }

  const upgradePlanSlug = params.upgradePlanSlug || "pro-monthly";
  const upgradePlanName = params.upgradePlanName || "Pro Multi-Branch";
  const upgradePrice = params.upgradePriceInr ?? 3499;
  const appUrl = (
    process.env.NEXTAUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://gymos-roan.vercel.app"
  )
    .trim()
    .replace(/\/+$/, "");
  const billingLink = `${appUrl}/dashboard/billing?plan=${encodeURIComponent(upgradePlanSlug)}`;

  const message = params.was48HourPass
    ? `GymOS Alert: Aapka 48-hour trial/pass (${params.expiredPlanName}) expire ho gaya hai${params.accountName ? ` (${params.accountName})` : ""}. Workspace writes wapas shuru karne ke liye ${upgradePlanName} (₹${upgradePrice.toLocaleString("en-IN")}/month) YouPI-PG UPI PIN se pay karein: ${billingLink}`
    : `GymOS Alert: Aapka ${params.expiredPlanName} plan expire ho gaya hai. ${upgradePlanName} (₹${upgradePrice.toLocaleString("en-IN")}/month) par upgrade karne ke liye YouPI-PG se pay karein: ${billingLink}`;

  try {
    const res = await fetch(`${baseUrl}/api/v1/admin/whatsapp/test-message`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ to: ownerPhone, message }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return { sent: false, reason: `HTTP_${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    logger.warn("YouPI-PG WhatsApp reminder failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { sent: false, reason: "REQUEST_FAILED" };
  }
}
