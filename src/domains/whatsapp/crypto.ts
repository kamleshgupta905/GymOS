import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
function key() {
  const value = Buffer.from(
    process.env.WHATSAPP_ENCRYPTION_KEY || "",
    "base64",
  );
  if (value.length !== 32)
    throw new Error(
      "WHATSAPP_ENCRYPTION_KEY must contain 32 random base64-encoded bytes",
    );
  return value;
}
export function encryptToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), encrypted]
    .map((b) => b.toString("base64url"))
    .join(".");
}
export function decryptToken(encrypted: string) {
  const [iv, tag, body] = encrypted
    .split(".")
    .map((v) => Buffer.from(v, "base64url"));
  const cipher = createDecipheriv("aes-256-gcm", key(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(body), cipher.final()]).toString("utf8");
}
