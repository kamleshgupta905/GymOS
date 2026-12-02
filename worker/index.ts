/** Persistent process only; never imported by a Vercel route. */
import { randomUUID } from "crypto";
import { createServer } from "http";
import { prisma } from "../src/lib/prisma";
import { deliverMemberPush } from "../src/domains/member-auth/push";
import { LinkedDevicePool } from "./linked-device";
import { processOne, recoverQueue } from "../src/domains/whatsapp/queue";
const workerId = `whatsapp-${randomUUID()}`;
let stopping = false;
let running = false;
let lastSuccess = 0;
const startedAt = Date.now();
const watchdog = setInterval(() => {
  if (Date.now() - (lastSuccess || startedAt) > 180000) process.exit(1);
}, 30000);
let lastMaintenance = 0;
let timer: ReturnType<typeof setTimeout>;
const provider = new LinkedDevicePool(workerId);
const server = createServer((_req, res) => {
  res.writeHead(Date.now() - lastSuccess < 180000 ? 200 : 503);
  res.end("gymos-worker");
});
server.listen(3100, "127.0.0.1");
async function tick() {
  if (stopping) return;
  running = true;
  let active = false;
  try {
    if (Date.now() - lastMaintenance >= 30000) {
      await recoverQueue();
      lastMaintenance = Date.now();
    }
    await provider.reconcile();
    active = await processOne(workerId, provider);
    await deliverMemberPush();
    await prisma.workerHeartbeat.upsert({
      where: { id: workerId },
      create: { id: workerId, version: "2-linked-device" },
      update: { lastSeenAt: new Date() },
    });
    lastSuccess = Date.now();
  } catch (error) {
    const code = (error as { code?: string })?.code;
    console.error(
      JSON.stringify({
        event: "worker_tick_failed",
        workerId,
        code:
          typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)
            ? code
            : "WORKER_ERROR",
      }),
    );
  } finally {
    running = false;
    // Idle backoff limits PostgreSQL polling cost; actual interval/quota remain DB-enforced.
    if (!stopping) timer = setTimeout(() => void tick(), active ? 1000 : 2000);
  }
}
void tick();
async function shutdown() {
  stopping = true;
  clearTimeout(timer);
  clearInterval(watchdog);
  server.close();
  while (running) await new Promise((resolve) => setTimeout(resolve, 100));
  await provider.shutdown();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
