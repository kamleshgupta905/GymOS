import makeWASocket, {
  Browsers,
  DisconnectReason,
  type WASocket,
} from "@whiskeysockets/baileys";
import pino from "pino";
import { prisma } from "../src/lib/prisma";
import { encryptToken } from "../src/domains/whatsapp/crypto";
import { whatsAppAccountMaySend } from "../src/domains/whatsapp/entitlement";
import { linkedAuth } from "./linked-auth";
import {
  MetaCloudProvider,
  type WhatsAppProvider,
} from "../src/domains/whatsapp/provider";
const logger = pino({ level: "silent" }); // Library logs can contain credentials and message content.
type Session = { socket: WASocket; generation: number; ready: boolean };
export class LinkedDevicePool implements WhatsAppProvider {
  private sessions = new Map<string, Session>();
  private nextConnect = new Map<string, number>();
  private meta = new MetaCloudProvider();
  constructor(private owner: string) {}
  async reconcile() {
    const eligible = await prisma.$queryRaw<
      Array<{ id: string; sessionGeneration: number }>
    >`
      SELECT s.id, s."sessionGeneration" FROM "WhatsAppSender" s JOIN "Account" a ON a.id = s."accountId"
      WHERE s.provider = 'LINKED_DEVICE' AND s.enabled AND s."riskAcceptedAt" IS NOT NULL AND (${whatsAppAccountMaySend})
        AND EXISTS (SELECT 1 FROM "WhatsAppConnection" c WHERE c."senderId" = s.id AND c."chargesApproved")`;
    const ids = new Set(eligible.map((s) => s.id));
    for (const [id, session] of this.sessions) {
      const target = eligible.find((s) => s.id === id);
      if (!ids.has(id) || target?.sessionGeneration !== session.generation) {
        this.sessions.delete(id);
        const state = await prisma.whatsAppSender.findUnique({
          where: { id },
          select: { encryptedSession: true, connectionStatus: true },
        });
        if (
          state &&
          !state.encryptedSession &&
          state.connectionStatus === "DISCONNECTED"
        )
          await session.socket.logout().catch(() => undefined);
        else session.socket.end(new Error("SESSION_STOPPED"));
      }
    }
    for (const sender of eligible) {
      if ((this.nextConnect.get(sender.id) || 0) > Date.now()) continue;
      const lease = await prisma.whatsAppSender.updateMany({
        where: {
          id: sender.id,
          enabled: true,
          sessionGeneration: sender.sessionGeneration,
          OR: [
            { sessionOwner: this.owner },
            { sessionLeaseUntil: null },
            { sessionLeaseUntil: { lt: new Date() } },
          ],
        },
        data: {
          sessionOwner: this.owner,
          sessionLeaseUntil: new Date(Date.now() + 60000),
        },
      });
      if (!lease.count) {
        const old = this.sessions.get(sender.id);
        this.sessions.delete(sender.id);
        old?.socket.end(new Error("SESSION_LEASE_LOST"));
        continue;
      }
      if (this.sessions.has(sender.id)) continue;
      // Avoid reconnect storms if WhatsApp is unavailable.
      this.nextConnect.set(sender.id, Date.now() + 15000);
      try {
        await this.connect(sender.id, sender.sessionGeneration);
      } catch {
        await this.update(sender.id, sender.sessionGeneration, {
          connectionStatus: "ERROR",
          lastError: "CONNECTION_FAILED",
        });
      }
    }
  }
  private async update(
    id: string,
    generation: number,
    data: Parameters<typeof prisma.whatsAppSender.updateMany>[0]["data"],
  ) {
    return prisma.whatsAppSender.updateMany({
      where: {
        id,
        sessionOwner: this.owner,
        sessionGeneration: generation,
        enabled: true,
      },
      data,
    });
  }
  private async connect(id: string, generation: number) {
    await this.update(id, generation, {
      connectionStatus: "CONNECTING",
      lastError: null,
    });
    const auth = await linkedAuth(id, this.owner, generation);
    const socket = makeWASocket({
      auth: auth.state,
      logger,
      browser: Browsers.ubuntu("GymOS"),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      getMessage: async () => undefined,
      connectTimeoutMs: 20000,
      defaultQueryTimeoutMs: 20000,
    });
    const session = { socket, generation, ready: false };
    this.sessions.set(id, session);
    const failed = () => {
      if (this.sessions.get(id) === session) {
        this.sessions.delete(id);
        socket.end(new Error("SESSION_STORAGE_FAILED"));
      }
    };
    socket.ev.on("creds.update", () => {
      void auth.saveCreds().catch(failed);
    });
    let updates = Promise.resolve();
    socket.ev.on("connection.update", (event) => {
      updates = updates
        .then(async () => {
          if (this.sessions.get(id) !== session) return;
          if (event.qr)
            await this.update(id, generation, {
              connectionStatus: "QR",
              encryptedQr: encryptToken(event.qr),
              qrExpiresAt: new Date(Date.now() + 45000),
            });
          if (event.connection === "open") {
            const linkedPhone = socket.user?.id?.split(":")[0]?.split("@")[0];
            if (!linkedPhone || !/^\d{8,15}$/.test(linkedPhone))
              throw new Error("INVALID_LINKED_IDENTITY");
            const updated = await this.update(id, generation, {
              connectionStatus: "CONNECTED",
              linkedPhone,
              encryptedQr: null,
              qrExpiresAt: null,
              lastError: null,
            });
            session.ready = updated.count === 1;
            if (!session.ready) failed();
          }
          if (event.connection === "close") {
            this.sessions.delete(id);
            const code = (
              event.lastDisconnect?.error as {
                output?: { statusCode?: number };
              }
            )?.output?.statusCode;
            const loggedOut =
              code === DisconnectReason.loggedOut ||
              code === DisconnectReason.connectionReplaced;
            await this.update(id, generation, {
              connectionStatus: loggedOut ? "DISCONNECTED" : "RECONNECTING",
              encryptedQr: null,
              qrExpiresAt: null,
              lastError: loggedOut ? "RELINK_REQUIRED" : "CONNECTION_LOST",
              ...(loggedOut
                ? { enabled: false, encryptedSession: null, linkedPhone: null }
                : {}),
            });
            if (loggedOut)
              await prisma.whatsAppAuthKey.deleteMany({
                where: {
                  senderId: id,
                  Sender: {
                    sessionOwner: this.owner,
                    sessionGeneration: generation,
                    enabled: false,
                  },
                },
              });
            this.nextConnect.set(
              id,
              Date.now() +
                (code === DisconnectReason.restartRequired ? 1000 : 15000),
            );
          }
        })
        .catch(async () => {
          failed();
          await this.update(id, generation, {
            connectionStatus: "ERROR",
            lastError: "SESSION_UPDATE_FAILED",
          }).catch(() => undefined);
        });
    });
  }
  async send(input: Parameters<WhatsAppProvider["send"]>[0]) {
    if (input.provider !== "LINKED_DEVICE") return this.meta.send(input);
    const session = input.senderId
      ? this.sessions.get(input.senderId)
      : undefined;
    if (!session?.ready || !input.messageBody)
      return {
        status: "FAILED" as const,
        errorCode: "LINKED_DEVICE_NOT_READY",
        pause: true,
      };
    try {
      const result = await session.socket.sendMessage(
        `${input.to}@s.whatsapp.net`,
        { text: input.messageBody },
      );
      return result?.key.id
        ? {
            status: "SUBMITTED" as const,
            messageId: `qr:${input.senderId}:${result.key.id}`,
          }
        : {
            status: "UNKNOWN" as const,
            errorCode: "LINKED_RESPONSE_UNCERTAIN",
            pause: true,
          };
    } catch {
      return {
        status: "UNKNOWN" as const,
        errorCode: "LINKED_SEND_UNCERTAIN",
        pause: true,
      };
    }
  }
  async shutdown() {
    for (const session of this.sessions.values())
      session.socket.end(new Error("WORKER_STOPPING"));
    this.sessions.clear();
    await prisma.whatsAppSender.updateMany({
      where: { sessionOwner: this.owner },
      data: {
        sessionLeaseUntil: new Date(0),
        connectionStatus: "RECONNECTING",
      },
    });
  }
}
