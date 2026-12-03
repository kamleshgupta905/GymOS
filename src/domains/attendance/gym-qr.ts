import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { readEnvVar } from "@/lib/prisma-env";
function secret() {
  const value = readEnvVar("QR_SECRET") || readEnvVar("NEXTAUTH_SECRET");
  if (value) return value;
  if (process.env.NODE_ENV === "production")
    throw new Error("QR signing is not configured");
  return "fallback-dev-secret";
}
function signature(payload: string) {
  return createHmac("sha256", secret()).update(`gym-qr-v1.${payload}`).digest();
}
const schema = z.object({
  type: z.literal("gym-attendance"),
  gymId: z.string().uuid(),
  issuedAt: z.number().int(),
  expiresAt: z.number().int(),
  nonce: z.string().uuid(),
});
export function createGymAttendanceQr(gymId: string, now = Date.now()) {
  const expiresAt = now + 2 * 60 * 1000;
  return {
    // A compact, domain-separated signed payload keeps the QR readable on phones.
    qrData: (() => {
      const payload = Buffer.from(
        JSON.stringify([gymId, now, randomUUID()]),
      ).toString("base64url");
      return `gym-qr-v1.${payload}.${signature(payload).toString("base64url")}`;
    })(),
    expiresAt: new Date(expiresAt).toISOString(),
  };
}
export function readGymAttendanceQr(qrData: string, gymId: string) {
  try {
    const [prefix, payload, mac, extra] = qrData.split(".");
    if (prefix !== "gym-qr-v1" || !payload || !mac || extra) throw new Error();
    const supplied = Buffer.from(mac, "base64url");
    const expected = signature(payload);
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    )
      throw new Error();
    const [id, issuedAt, nonce] = JSON.parse(
      Buffer.from(payload, "base64url").toString(),
    );
    const parsed = schema.parse({
      type: "gym-attendance",
      gymId: id,
      issuedAt,
      expiresAt: issuedAt + 120000,
      nonce,
    });
    if (parsed.gymId !== gymId) throw new Error();
    return parsed;
  } catch {
    throw new Error("Scan the attendance QR displayed by your own gym");
  }
}
export function assertFreshGymQr(
  data: ReturnType<typeof readGymAttendanceQr>,
  now: number,
) {
  if (
    data.issuedAt > now + 30000 ||
    data.expiresAt <= now ||
    data.expiresAt - data.issuedAt !== 120000
  )
    throw new Error("This QR has expired. Scan the current QR at reception");
}
