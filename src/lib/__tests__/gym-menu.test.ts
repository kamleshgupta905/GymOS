import { NextRequest } from "next/server";
import { defaultGymMenu, menuUrlVisible, parseGymMenu } from "@/lib/gym-menu";
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    setting: { findUnique: jest.fn(), upsert: jest.fn() },
    gym: { findUnique: jest.fn() },
    accountMembership: { findFirst: jest.fn() },
    user: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/gym-scope", () => ({
  resolveGymIdForUser: jest.fn(),
  readRequestedGymIdFromRequest: (r: NextRequest) =>
    r.nextUrl.searchParams.get("gymId"),
}));
jest.mock("@/lib/saas/entitlements", () => ({
  enforceGymWriteEntitlement: jest.fn(async () => null),
}));
jest.mock("@/lib/middleware/rate-limit", () => ({
  withRateLimit: jest.fn(() => null),
}));
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resolveGymIdForUser } from "@/lib/gym-scope";
import { enforceGymWriteEntitlement } from "@/lib/saas/entitlements";
import { GET, PUT } from "@/app/api/settings/menu/route";
const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const actor = { user: { id: "owner", role: "ADMIN" } };
function request(
  preferences: unknown = defaultGymMenu(),
  origin = "https://gymos.example",
) {
  return new NextRequest(
    "https://gymos.example/api/settings/menu?gymId=gym-a",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ preferences }),
    },
  );
}
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(auth).mockResolvedValue(actor as never);
  jest.mocked(resolveGymIdForUser).mockResolvedValue("gym-a");
  jest.mocked(enforceGymWriteEntitlement).mockResolvedValue(null);
  db.gym.findUnique.mockResolvedValue({ accountId: "account-a" });
  db.accountMembership.findFirst.mockResolvedValue({
    role: "OWNER",
    isActive: true,
  });
  db.user.findUnique.mockResolvedValue({
    role: "ADMIN",
    accountId: "account-a",
  });
  db.setting.findUnique.mockResolvedValue({
    value: JSON.stringify({ ...defaultGymMenu(), classes: true }),
  });
  db.setting.upsert.mockResolvedValue({});
});
it("round-trips explicit choices, hides nested routes and ignores invalid stored values", () => {
  const prefs = parseGymMenu(
    JSON.stringify({
      ...defaultGymMenu(),
      members: false,
      classes: true,
      workspace: "yes",
    }),
  );
  expect(menuUrlVisible("/dashboard/members/new", prefs)).toBe(false);
  expect(menuUrlVisible("/dashboard/classes", prefs)).toBe(true);
  expect(menuUrlVisible("/dashboard/workspace", prefs)).toBe(false);
  expect(menuUrlVisible("/dashboard/settings?tab=features", prefs)).toBe(true);
  expect(parseGymMenu("bad-json")).toEqual(defaultGymMenu());
});
it("saves only under the authorized gym and reads saved choices without caching", async () => {
  const preferences = { ...defaultGymMenu(), classes: true };
  const response = await PUT(request(preferences));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(db.setting.upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { gymId_key: { gymId: "gym-a", key: "dashboard_menu_v1" } },
      create: expect.objectContaining({
        gymId: "gym-a",
        value: JSON.stringify(preferences),
      }),
    }),
  );
  expect((await response.json()).preferences.classes).toBe(true);
});
it("denies foreign gym requests instead of writing to the fallback gym", async () => {
  jest.mocked(resolveGymIdForUser).mockResolvedValue("different-gym");
  expect((await PUT(request())).status).toBe(403);
  expect(db.setting.upsert).not.toHaveBeenCalled();
});
it("rejects staff, inactive members, stale owner sessions and cross-origin changes", async () => {
  for (const member of [
    { role: "STAFF", isActive: true },
    { role: "OWNER", isActive: false },
  ]) {
    db.accountMembership.findFirst.mockResolvedValue(member);
    expect((await PUT(request())).status).toBe(403);
  }
  db.accountMembership.findFirst.mockResolvedValue({
    role: "OWNER",
    isActive: true,
  });
  db.user.findUnique.mockResolvedValue({
    role: "SUB_ADMIN",
    accountId: "account-a",
  });
  expect((await PUT(request())).status).toBe(403);
  expect(
    (await PUT(request(defaultGymMenu(), "https://untrusted.example"))).status,
  ).toBe(403);
  expect(db.setting.upsert).not.toHaveBeenCalled();
});
it("rejects partial or unknown preferences and respects the existing subscription write gate", async () => {
  expect((await PUT(request({ members: false }))).status).toBe(400);
  expect(
    (await PUT(request({ ...defaultGymMenu(), unknown: true }))).status,
  ).toBe(400);
  const { NextResponse } = await import("next/server");
  jest
    .mocked(enforceGymWriteEntitlement)
    .mockResolvedValue(
      NextResponse.json({ error: "Expired" }, { status: 402 }),
    );
  expect((await PUT(request())).status).toBe(402);
  expect(db.setting.upsert).not.toHaveBeenCalled();
});
it("lets authorized staff read menu choices and denies anonymous reads", async () => {
  const get = new NextRequest(
    "https://gymos.example/api/settings/menu?gymId=gym-a",
  );
  jest
    .mocked(auth)
    .mockResolvedValue({ user: { id: "staff", role: "SUB_ADMIN" } } as never);
  expect((await GET(get)).status).toBe(200);
  jest.mocked(auth).mockResolvedValue(null as never);
  expect((await GET(get)).status).toBe(401);
});
