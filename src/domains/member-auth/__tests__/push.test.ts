import type { PrismaClient } from "@prisma/client";
import * as webpush from "web-push";
import { deliverMemberPush } from "../push";
jest.mock("web-push", () => ({
  setVapidDetails: jest.fn(),
  sendNotification: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
describe("member push delivery", () => {
  const device = {
    id: "device",
    endpoint: "https://fcm.googleapis.com/fcm/send/test",
    p256dh: "public",
    auth: "auth",
  };
  function fixture() {
    return {
      $queryRaw: jest.fn(async () => [
        { id: "notice", gymId: "gym-a", memberId: "member-a" },
      ]),
      memberPushDevice: {
        findMany: jest.fn(async () => [device]),
        deleteMany: jest.fn(async () => ({ count: 1 })),
      },
      memberNotification: { update: jest.fn(async () => ({})) },
    };
  }
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "public-key";
    process.env.VAPID_PRIVATE_KEY = "private-key";
    process.env.VAPID_SUBJECT = "mailto:operator@example.com";
  });
  test("sends only a generic lock-screen payload to scoped devices", async () => {
    const db = fixture();
    jest
      .mocked(webpush.sendNotification)
      .mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    await deliverMemberPush(db as unknown as PrismaClient);
    expect(db.memberPushDevice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          gymId: "gym-a",
          memberId: "member-a",
          Member: { deletedAt: null },
        },
      }),
    );
    expect(
      JSON.parse(
        String(jest.mocked(webpush.sendNotification).mock.calls[0][1]),
      ),
    ).toEqual({
      title: "GymOS Member",
      body: "You have a new gym update.",
      url: "/member",
    });
    expect(db.memberNotification.update).toHaveBeenCalledWith({
      where: { id: "notice" },
      data: { pushStatus: "SUBMITTED" },
    });
  });
  test("removes expired devices", async () => {
    const db = fixture();
    jest
      .mocked(webpush.sendNotification)
      .mockRejectedValue({ statusCode: 410 });
    await deliverMemberPush(db as unknown as PrismaClient);
    expect(db.memberPushDevice.deleteMany).toHaveBeenCalledWith({
      where: { id: "device" },
    });
  });
  test("records failures without uncontrolled retries", async () => {
    const db = fixture();
    jest
      .mocked(webpush.sendNotification)
      .mockRejectedValue({ statusCode: 503 });
    await deliverMemberPush(db as unknown as PrismaClient);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    expect(db.memberNotification.update).toHaveBeenCalledWith({
      where: { id: "notice" },
      data: { pushStatus: "FAILED" },
    });
  });
  test("keeps inbox records pending when push is unconfigured", async () => {
    const db = fixture();
    delete process.env.VAPID_PRIVATE_KEY;
    await deliverMemberPush(db as unknown as PrismaClient);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });
});
