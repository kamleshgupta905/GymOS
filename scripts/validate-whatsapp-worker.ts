/** Disposable PostgreSQL integration tests. Never point at customer infrastructure. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import {
  enqueueWhatsApp,
  claimNext,
  processOne,
  recoverQueue,
} from "../src/domains/whatsapp/queue";
import { listGymsForUser, userCanAccessGym } from "../src/lib/gym-scope";
import { startJob } from "../src/lib/cron/job-tracker";
import { hasWhatsAppAccess } from "../src/domains/whatsapp/entitlement";
import { linkedAuth } from "../worker/linked-auth";
import { encryptToken } from "../src/domains/whatsapp/crypto";
const db = new PrismaClient();
if (
  process.env.GYMOS_DISPOSABLE_DB !== "1" ||
  !process.env.DATABASE_URL?.includes("gymos_test")
)
  throw new Error("Requires explicit disposable gymos_test database");
process.env.WHATSAPP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
const suffix = randomUUID();
const planId = `worker-plan-${suffix}`;
const accountIds: string[] = [];
const gymIds: string[] = [];
const senderIds: string[] = [];
let assertions = 0;
function check(value: unknown, label: string) {
  assert.ok(value, label);
  assertions++;
  console.log(`PASS ${label}`);
}
async function setTrial(accountId: string, expired = false) {
  const startedAt = new Date(Date.now() - (expired ? 72 * 3600000 : 60000));
  await db.account.update({
    where: { id: accountId },
    data: {
      status: "TRIAL",
      trialStartedAt: startedAt,
      trialExpiresAt: new Date(startedAt.getTime() + 48 * 3600000),
    },
  });
}
async function main() {
  // Clean only fixtures from interrupted runs in this explicitly disposable database.
  const old = await db.account.findMany({
    where: { name: { startsWith: "worker-test-" } },
    include: { Gym: { select: { id: true } } },
  });
  const oldGyms = old.flatMap((a) => a.Gym.map((g) => g.id));
  const oldSenders = await db.whatsAppSender.findMany({
    where: { accountId: { in: old.map((a) => a.id) } },
    select: { id: true },
  });
  await db.outboundWhatsAppMessage.deleteMany({
    where: { gymId: { in: oldGyms } },
  });
  await db.whatsAppDailyQuota.deleteMany({
    where: {
      scopeKey: {
        in: [
          ...oldGyms.map((id) => `gym:${id}`),
          ...oldSenders.map((s) => `sender:${s.id}`),
        ],
      },
    },
  });
  await db.whatsAppConnection.deleteMany({ where: { gymId: { in: oldGyms } } });
  await db.whatsAppSender.deleteMany({
    where: { id: { in: oldSenders.map((s) => s.id) } },
  });
  await db.memberMessagingConsent.deleteMany({
    where: { gymId: { in: oldGyms } },
  });
  await db.member.deleteMany({ where: { gymId: { in: oldGyms } } });
  await db.account.deleteMany({ where: { id: { in: old.map((a) => a.id) } } });
  const tenantConstraints = [
    "AccountMembership_gymId_accountId_fkey",
    "Attendance_memberId_gymId_fkey",
    "Bill_memberId_gymId_fkey",
    "DietPlanAssignment_memberId_gymId_fkey",
    "FcmDeviceToken_gymId_accountId_fkey",
    "Membership_memberId_gymId_fkey",
    "Membership_planId_gymId_fkey",
    "PasswordResetToken_gymId_accountId_fkey",
    "Payment_memberId_gymId_fkey",
    "Payment_planId_gymId_fkey",
    "StaffNotification_gymId_accountId_fkey",
    "SupportTicket_gymId_accountId_fkey",
    "TrainerClient_memberId_gymId_fkey",
    "TrainerCommission_memberId_gymId_fkey",
    "Workout_memberId_gymId_fkey",
  ];
  const constraints = await db.$queryRaw<
    Array<{ name: string }>
  >`SELECT conname::text AS name FROM pg_constraint WHERE conname::text = ANY(${tenantConstraints}::text[])`;
  check(
    new Set(constraints.map((c) => c.name)).size === tenantConstraints.length,
    "all 15 legacy composite tenant foreign keys are preserved",
  );
  const jobName = `worker-test-${suffix}`;
  const jobs = await Promise.all(
    Array.from({ length: 15 }, () => startJob(jobName)),
  );
  check(
    jobs.filter((j) => j.ok).length === 1,
    "cron admission lock prevents overlapping serverless jobs",
  );
  await db.jobExecution.deleteMany({ where: { jobName } });
  await db.saasPlan.create({
    data: {
      id: planId,
      slug: planId,
      name: "Worker test paid plan",
      priceInr: 999,
    },
  });
  for (let i = 0; i < 2; i++) {
    const account = await db.account.create({
      data: { name: `worker-test-${suffix}-${i}`, status: "ACTIVE" },
    });
    accountIds.push(account.id);
    check(
      !(await hasWhatsAppAccess(account.id, db)),
      "legacy active account without payment cannot automate WhatsApp",
    );
    const sub = await db.saasSubscription.create({
      data: {
        accountId: account.id,
        planId,
        status: "TRIAL",
        currentPeriodStart: new Date(Date.now() - 60000),
        currentPeriodEnd: new Date(Date.now() + 86400000),
      },
    });
    check(
      !(await hasWhatsAppAccess(account.id, db)),
      "a subscription row alone cannot fake an active free trial",
    );
    await setTrial(account.id);
    check(
      await hasWhatsAppAccess(account.id, db),
      "active 48-hour free trial can connect and send WhatsApp",
    );
    await setTrial(account.id, true);
    check(
      !(await hasWhatsAppAccess(account.id, db)),
      "expired free trial cannot connect or send",
    );
    await db.account.update({
      where: { id: account.id },
      data: { status: "ACTIVE" },
    });
    await db.saasSubscription.update({
      where: { id: sub.id },
      data: { status: "ACTIVE", currentPeriodEnd: new Date(Date.now() - 1000) },
    });
    check(
      !(await hasWhatsAppAccess(account.id, db)),
      "expired paid subscription cannot automate WhatsApp",
    );
    await db.saasSubscription.update({
      where: { id: sub.id },
      data: { currentPeriodEnd: new Date(Date.now() + 86400000) },
    });
    check(
      await hasWhatsAppAccess(account.id, db),
      "current paid subscription can automate WhatsApp",
    );
    const gym = await db.gym.create({
      data: { accountId: account.id, name: "Integration test" },
    });
    gymIds.push(gym.id);
    const sender = await db.whatsAppSender.create({
      data: {
        accountId: account.id,
        phoneNumberId: `${i}-${suffix}`,
        encryptedToken: encryptToken("mock-token"),
        enabled: true,
      },
    });
    senderIds.push(sender.id);
    await db.whatsAppConnection.create({
      data: {
        gymId: gym.id,
        accountId: account.id,
        senderId: sender.id,
        enabled: true,
        chargesApproved: true,
      },
    });
    await db.member.create({
      data: {
        id: `member-${suffix}-${i}`,
        gymId: gym.id,
        name: "Test only",
        phone: "919999999999",
        nextRenewalDate: new Date(Date.now() + 86400000),
      },
    });
    await db.memberMessagingConsent.create({
      data: {
        gymId: gym.id,
        memberId: `member-${suffix}-${i}`,
        optedIn: true,
        source: "test",
      },
    });
    await db.whatsAppTemplate.create({
      data: {
        id: `template-${suffix}-${i}`,
        gymId: gym.id,
        name: "test",
        body: "Hello",
        metaTemplateName: "test",
        isApproved: true,
      },
    });
  }
  const [gymA, gymB] = gymIds;
  const [senderA, senderB] = senderIds;
  await db.saasPlan.update({ where: { id: planId }, data: { priceInr: 1 } });
  check(
    !(await hasWhatsAppAccess(accountIds[0], db)),
    "one-rupee subscription cannot unlock WhatsApp even with ACTIVE status",
  );
  await assert.rejects(() =>
    enqueueWhatsApp(
      {
        gymId: gymA,
        memberId: `member-${suffix}-0`,
        templateId: `template-${suffix}-0`,
        parameters: [],
        idempotencyKey: "retired-one-rupee",
        expiresAt: new Date(Date.now() + 60000),
      },
      db,
    ),
  );
  assertions++;
  await db.saasPlan.update({ where: { id: planId }, data: { priceInr: 999 } });
  await db.whatsAppSender.update({
    where: { id: senderB },
    data: {
      provider: "LINKED_DEVICE",
      sessionOwner: suffix,
      sessionLeaseUntil: new Date(Date.now() + 60000),
      connectionStatus: "CONNECTED",
    },
  });
  const auth = await linkedAuth(senderB, suffix, 0);
  const keyData = Buffer.from("private-test-key-material");
  await auth.state.keys.set({
    "pre-key": { "1": { public: keyData, private: keyData } },
  });
  const stored = await db.whatsAppAuthKey.findFirstOrThrow({
    where: { senderId: senderB },
  });
  check(
    !stored.encryptedValue.includes("private-test") &&
      !stored.encryptedValue.includes(keyData.toString("base64")),
    "session keys are encrypted at rest",
  );
  const restarted = await linkedAuth(senderB, suffix, 0);
  const recovered = await restarted.state.keys.get("pre-key", ["1"]);
  check(
    Buffer.from(recovered["1"].private).equals(keyData),
    "session keys survive worker restart",
  );
  await db.whatsAppSender.update({
    where: { id: senderB },
    data: { sessionGeneration: { increment: 1 } },
  });
  await assert.rejects(() => auth.saveCreds());
  await assert.rejects(async () =>
    auth.state.keys.set({
      "pre-key": { "2": { public: keyData, private: keyData } },
    }),
  );
  assertions += 2;
  await setTrial(accountIds[1]);
  const qrMessage = await enqueueWhatsApp(
    {
      gymId: gymB,
      memberId: `member-${suffix}-1`,
      message: "Membership reminder",
      parameters: [],
      idempotencyKey: "qr-message-body",
      expiresAt: new Date(Date.now() + 60000),
    },
    db,
  );
  check(
    qrMessage.messageBody === "Membership reminder",
    "free trial can enqueue a linked-device message with the reviewed snapshot",
  );
  await setTrial(accountIds[1], true);
  await db.saasSubscription.updateMany({
    where: { accountId: accountIds[1] },
    data: { currentPeriodEnd: new Date(Date.now() - 1000) },
  });
  await db.whatsAppSender.update({
    where: { id: senderA },
    data: { enabled: false },
  });
  check(
    (await claimNext("expired-qr-plan", db)) === null,
    "trial expiry after enqueue prevents QR dispatch",
  );
  await db.saasSubscription.updateMany({
    where: { accountId: accountIds[1] },
    data: { currentPeriodEnd: new Date(Date.now() + 86400000) },
  });
  await db.account.update({
    where: { id: accountIds[1] },
    data: { status: "ACTIVE" },
  });
  await db.whatsAppSender.update({
    where: { id: senderB },
    data: { sessionOwner: "qr-provider-test" },
  });
  check(
    (await claimNext("different-socket-owner", db)) === null,
    "another process cannot claim a linked-device sender owned by a live worker",
  );
  let linkedPayload = "";
  await processOne(
    "qr-provider-test",
    {
      send: async (input) => {
        linkedPayload = `${input.provider}:${input.messageBody}`;
        return { status: "SUBMITTED", messageId: `qr-test-${suffix}` };
      },
    },
    db,
  );
  check(
    linkedPayload === "LINKED_DEVICE:Membership reminder",
    "worker routes persisted QR text to the linked-device provider",
  );
  await db.whatsAppSender.update({
    where: { id: senderB },
    data: { provider: "META", lastAttemptAt: null, leaseUntil: null },
  });
  await db.whatsAppSender.update({
    where: { id: senderA },
    data: { enabled: true },
  });
  await db.whatsAppDailyQuota.deleteMany({
    where: { scopeKey: { in: [`gym:${gymB}`, `sender:${senderB}`] } },
  });
  // Pause second sender so claims are deterministic during Gym A assertions.
  await db.whatsAppSender.update({
    where: { id: senderB },
    data: { enabled: false },
  });
  const input = {
    gymId: gymA,
    memberId: `member-${suffix}-0`,
    templateId: `template-${suffix}-0`,
    idempotencyKey: "idempotent-000",
    parameters: [],
    expiresAt: new Date(Date.now() + 86400000),
  };
  const duplicates = await Promise.all(
    Array.from({ length: 10 }, () => enqueueWhatsApp(input, db)),
  );
  check(
    new Set(duplicates.map((m) => m.id)).size === 1,
    "concurrent enqueue is idempotent",
  );
  await assert.rejects(() =>
    enqueueWhatsApp(
      {
        ...input,
        memberId: `member-${suffix}-1`,
        idempotencyKey: "cross-tenant-test",
      },
      db,
    ),
  );
  assertions++;
  console.log("PASS cross-tenant member rejected");
  for (let i = 1; i < 55; i++)
    await enqueueWhatsApp({ ...input, idempotencyKey: `message-${i}` }, db);
  const claims = await Promise.all(
    Array.from({ length: 15 }, (_, i) => claimNext(`worker-${i}`, db)),
  );
  check(
    claims.filter(Boolean).length === 1,
    "concurrent workers claim only one message per sender",
  );
  check(
    (await claimNext("too-soon", db)) === null,
    "sender lease and 30-second interval block concurrent attempts",
  );
  const claimed = claims.find(Boolean)!;
  await db.outboundWhatsAppMessage.update({
    where: { id: claimed.id },
    data: { leaseUntil: new Date(0) },
  });
  await recoverQueue(db);
  check(
    (
      await db.outboundWhatsAppMessage.findUniqueOrThrow({
        where: { id: claimed.id },
      })
    ).status === "UNKNOWN",
    "worker restart quarantines uncertain sends",
  );
  let sent = 0;
  const provider = {
    send: async () => {
      sent++;
      return {
        status: "SUBMITTED" as const,
        messageId: `mock-${suffix}-${sent}`,
      };
    },
  };
  for (let i = 0; i < 55; i++) {
    await db.whatsAppSender.update({
      where: { id: senderA },
      data: { lastAttemptAt: new Date(0), leaseUntil: null },
    });
    await processOne("worker-test", provider, db);
  }
  check(sent === 44, "45/day maximum includes the uncertain reserved attempt");
  const quota = await db.whatsAppDailyQuota.findMany({
    where: { scopeKey: { in: [`gym:${gymA}`, `sender:${senderA}`] } },
  });
  check(
    quota.length === 2 && quota.every((q) => q.used === 45),
    "gym and sending-account quotas both cap at 45",
  );
  const sharedGym = await db.gym.create({
    data: { name: "Shared sending branch", accountId: accountIds[0] },
  });
  gymIds.push(sharedGym.id);
  const staff = await db.user.create({
    data: {
      id: `worker-staff-${suffix}`,
      name: "Worker branch test",
      contactNumber: `staff-${suffix}`,
      accountId: accountIds[0],
      role: "SUB_ADMIN",
    },
  });
  const staffMembership = await db.accountMembership.create({
    data: {
      userId: staff.id,
      accountId: accountIds[0],
      gymId: gymA,
      role: "STAFF",
    },
  });
  await db.staffBranchAssignment.create({
    data: {
      membershipId: staffMembership.id,
      accountId: accountIds[0],
      gymId: sharedGym.id,
    },
  });
  const visible = await listGymsForUser(staff.id);
  check(
    visible.length === 2 && visible.some((g) => g.id === sharedGym.id),
    "staff sees both authorized branches",
  );
  check(
    !(await userCanAccessGym(staff.id, gymB)),
    "multi-branch staff cannot access another business",
  );
  await assert.rejects(() =>
    db.staffBranchAssignment.create({
      data: {
        membershipId: staffMembership.id,
        accountId: accountIds[0],
        gymId: gymB,
      },
    }),
  );
  assertions++;
  console.log("PASS database rejects cross-account branch assignment");
  await db.whatsAppConnection.create({
    data: {
      gymId: sharedGym.id,
      accountId: accountIds[0],
      senderId: senderA,
      enabled: true,
      chargesApproved: true,
    },
  });
  await db.member.create({
    data: {
      id: `shared-${suffix}`,
      gymId: sharedGym.id,
      name: "Shared test",
      phone: "919999999998",
    },
  });
  await db.memberMessagingConsent.create({
    data: {
      gymId: sharedGym.id,
      memberId: `shared-${suffix}`,
      optedIn: true,
      source: "test",
    },
  });
  await db.whatsAppTemplate.create({
    data: {
      id: `shared-template-${suffix}`,
      gymId: sharedGym.id,
      name: "shared",
      body: "Hello",
      metaTemplateName: "test",
      isApproved: true,
    },
  });
  await enqueueWhatsApp(
    {
      ...input,
      gymId: sharedGym.id,
      memberId: `shared-${suffix}`,
      templateId: `shared-template-${suffix}`,
      idempotencyKey: "shared-quota-test",
    },
    db,
  );
  check(
    (await claimNext("shared-account", db)) === null,
    "second gym cannot bypass a shared sending-account quota",
  );
  await assert.rejects(() =>
    db.outboundWhatsAppMessage.create({
      data: {
        gymId: gymA,
        memberId: `member-${suffix}-1`,
        idempotencyKey: "invalid-fk",
        templateName: "test",
        parameters: [],
        expiresAt: input.expiresAt,
      },
    }),
  );
  assertions++;
  console.log("PASS database rejects cross-tenant member relationship");
  await assert.rejects(() =>
    db.whatsAppDailyQuota.updateMany({
      where: { scopeKey: `gym:${gymA}` },
      data: { used: 46 },
    }),
  );
  assertions++;
  console.log("PASS database constraint rejects hard-cap override");
  await db.whatsAppDailyQuota.updateMany({
    where: { scopeKey: { in: [`gym:${gymA}`, `sender:${senderA}`] } },
    data: { day: new Date("2000-01-01") },
  });
  await db.whatsAppSender.update({
    where: { id: senderA },
    data: { lastAttemptAt: new Date(0), leaseUntil: null },
  });
  check(
    await processOne("new-day", provider, db),
    "new calendar day receives fresh capacity",
  );
  await db.memberMessagingConsent.update({
    where: { gymId_memberId: { gymId: gymA, memberId: input.memberId } },
    data: { optedIn: false },
  });
  await recoverQueue(db);
  check(
    (await db.outboundWhatsAppMessage.count({
      where: { gymId: gymA, status: { in: ["PENDING", "SCHEDULED"] } },
    })) === 0,
    "opt-out cancels pending messages before dispatch",
  );
  await db.whatsAppSender.update({
    where: { id: senderB },
    data: { enabled: true },
  });
  const jobB = await enqueueWhatsApp(
    {
      ...input,
      gymId: gymB,
      memberId: `member-${suffix}-1`,
      templateId: `template-${suffix}-1`,
      idempotencyKey: "disconnect-test",
    },
    db,
  );
  await db.whatsAppConnection.update({
    where: { gymId: gymB },
    data: { enabled: false },
  });
  check(
    (await claimNext("disconnected", db)) === null,
    "disconnected connection pauses its queue",
  );
  check(
    (
      await db.outboundWhatsAppMessage.findUniqueOrThrow({
        where: { id: jobB.id },
      })
    ).status === "PENDING",
    "queued job survives connection loss and restart",
  );
  await db.whatsAppConnection.update({
    where: { gymId: gymB },
    data: { enabled: true },
  });
  await processOne(
    "unknown-provider",
    {
      send: async () => ({
        status: "UNKNOWN",
        errorCode: "TIMEOUT",
        pause: true,
      }),
    },
    db,
  );
  check(
    !(await db.whatsAppSender.findUniqueOrThrow({ where: { id: senderB } }))
      .enabled,
    "uncertain delivery pauses sender without retry",
  );
  const campaign = await db.whatsAppCampaign.create({
    data: { gymId: gymB, name: "Cancelled test", status: "QUEUED" },
  });
  const campaignMessage = await enqueueWhatsApp(
    {
      ...input,
      gymId: gymB,
      memberId: `member-${suffix}-1`,
      templateId: `template-${suffix}-1`,
      idempotencyKey: "campaign-stop",
      campaignId: campaign.id,
    },
    db,
  );
  await db.whatsAppCampaign.update({
    where: { id: campaign.id },
    data: { status: "FAILED" },
  });
  await recoverQueue(db);
  check(
    (
      await db.outboundWhatsAppMessage.findUniqueOrThrow({
        where: { id: campaignMessage.id },
      })
    ).status === "CANCELLED",
    "stopped campaigns cannot continue sending",
  );
  console.log(
    `${assertions} PostgreSQL worker assertions passed; no real messages sent.`,
  );
}
async function cleanup() {
  await db.outboundWhatsAppMessage.deleteMany({
    where: { gymId: { in: gymIds } },
  });
  await db.whatsAppDailyQuota.deleteMany({
    where: {
      scopeKey: {
        in: [
          ...gymIds.map((id) => `gym:${id}`),
          ...senderIds.map((id) => `sender:${id}`),
        ],
      },
    },
  });
  await db.whatsAppConnection.deleteMany({ where: { gymId: { in: gymIds } } });
  await db.whatsAppSender.deleteMany({ where: { id: { in: senderIds } } });
  await db.memberMessagingConsent.deleteMany({
    where: { gymId: { in: gymIds } },
  });
  await db.member.deleteMany({ where: { gymId: { in: gymIds } } });
  await db.account.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { id: `worker-staff-${suffix}` } });
  await db.saasPlan.deleteMany({ where: { id: planId } });
  await db.$disconnect();
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(cleanup);
