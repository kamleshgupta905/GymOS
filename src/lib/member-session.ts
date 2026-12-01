import { createHmac, timingSafeEqual } from "crypto";

function getMemberSessionSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET ?? process.env.MEMBER_SESSION_SECRET;
  if (secret && secret.trim().length > 0) {
    return secret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("NEXTAUTH_SECRET or MEMBER_SESSION_SECRET must be set in production");
  }
  return "dev-member-session";
}

export function signMemberSession(memberId: string, gymId: string): string {
  const secret = getMemberSessionSecret();
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = `${memberId}:${gymId}:${exp}`;
  const sig = createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}:${sig}`;
}

export function verifyMemberSession(
  token: string,
): { memberId: string; gymId: string } | null {
  const parts = token.split(":");
  if (parts.length !== 4) return null;
  const [memberId, gymId, expStr, sig] = parts;
  if (!memberId || !gymId || !expStr || !sig) return null;

  let secret: string;
  try {
    secret = getMemberSessionSecret();
  } catch {
    return null;
  }

  const expiresAt = Number(expStr);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;
  const payload = `${memberId}:${gymId}:${expStr}`;
  const expected = createHmac("sha256", secret).update(payload).digest("hex");
  if (sig.length !== expected.length) return null;

  try {
    if (
      !timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) ||
      Number(expStr) < Date.now()
    ) {
      return null;
    }
  } catch {
    return null;
  }
  return { memberId, gymId };
}
