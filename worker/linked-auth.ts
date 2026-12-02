import {
  BufferJSON,
  initAuthCreds,
  proto,
  type AuthenticationState,
} from "@whiskeysockets/baileys";
import { prisma } from "../src/lib/prisma";
import { encryptToken, decryptToken } from "../src/domains/whatsapp/crypto";

/** SQL key store. Session material is encrypted; every write is fenced to the socket owner. */
export async function linkedAuth(
  senderId: string,
  owner: string,
  generation: number,
) {
  const sender = await prisma.whatsAppSender.findUniqueOrThrow({
    where: { id: senderId },
  });
  const creds: AuthenticationState["creds"] = sender.encryptedSession
    ? JSON.parse(decryptToken(sender.encryptedSession), BufferJSON.reviver)
    : initAuthCreds();
  const fence = {
    id: senderId,
    enabled: true,
    sessionOwner: owner,
    sessionGeneration: generation,
    sessionLeaseUntil: { gt: new Date() },
  };
  async function saveCreds() {
    const saved = await prisma.whatsAppSender.updateMany({
      where: { ...fence, sessionLeaseUntil: { gt: new Date() } },
      data: {
        encryptedSession: encryptToken(
          JSON.stringify(creds, BufferJSON.replacer),
        ),
      },
    });
    if (!saved.count) throw new Error("SESSION_LEASE_LOST");
  }
  const keys: AuthenticationState["keys"] = {
    get: async (category, ids) => {
      const rows = await prisma.whatsAppAuthKey.findMany({
        where: { senderId, category, keyId: { in: ids } },
      });
      return Object.fromEntries(
        rows.map((row) => {
          let value = JSON.parse(
            decryptToken(row.encryptedValue),
            BufferJSON.reviver,
          );
          if (category === "app-state-sync-key")
            value = proto.Message.AppStateSyncKeyData.fromObject(value);
          return [row.keyId, value];
        }),
      );
    },
    set: async (data) => {
      await prisma.$transaction(
        async (tx) => {
          const held = await tx.whatsAppSender.updateMany({
            where: { ...fence, sessionLeaseUntil: { gt: new Date() } },
            data: { sessionOwner: owner },
          });
          if (!held.count) throw new Error("SESSION_LEASE_LOST");
          for (const [category, values] of Object.entries(data)) {
            for (const [keyId, value] of Object.entries(values || {})) {
              const where = {
                senderId_category_keyId: { senderId, category, keyId },
              };
              if (value) {
                const encryptedValue = encryptToken(
                  JSON.stringify(value, BufferJSON.replacer),
                );
                await tx.whatsAppAuthKey.upsert({
                  where,
                  create: { senderId, category, keyId, encryptedValue },
                  update: { encryptedValue },
                });
              } else
                await tx.whatsAppAuthKey.deleteMany({
                  where: { senderId, category, keyId },
                });
            }
          }
        },
        { timeout: 15000 },
      );
    },
  };
  await saveCreds();
  return { state: { creds, keys } satisfies AuthenticationState, saveCreds };
}
