import { NextRequest } from "next/server";
import type { PrivateStorageAdapter } from "@/lib/storage/types";
import { encodePrivateStorageRef } from "@/lib/storage/object-keys";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

type MockGym = { id: string; accountId: string; logoStorageKey: string | null };
type MockMember = {
  id: string;
  gymId: string;
  name: string;
  photo: string | null;
  deletedAt: Date | null;
};
type MockMembership = {
  userId: string;
  accountId: string;
  gymId: string | null;
  role: "OWNER" | "ADMIN" | "MANAGER" | "RECEPTIONIST" | "TRAINER" | "STAFF";
  isActive: boolean;
};

const dbState = {
  session: null as null | {
    user: {
      id: string;
      role: string;
      isSuperAdmin?: boolean;
      mustChangePassword?: boolean;
    };
  },
  users: new Map<string, { id: string; isActive: boolean; isSuperAdmin: boolean; accountId: string | null }>(),
  gyms: new Map<string, MockGym>(),
  members: new Map<string, MockMember>(),
  memberships: [] as MockMembership[],
  trainerClients: [] as Array<{ gymId: string; trainerId: string; memberId: string; isActive: boolean }>,
  saasPayments: new Map<string, { id: string; accountId: string; screenshotStorageKey: string | null }>(),
  failNextMemberUpdate: false,
  failNextGymUpdate: false,
  beforeMemberUpdateMany: null as null | (() => void),
  beforeGymUpdateMany: null as null | (() => void),
};

const mockLoggerWarn = jest.fn();

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => dbState.session),
}));

jest.mock("@/lib/logger", () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: (...args: unknown[]) => mockLoggerWarn(...args),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        return dbState.users.get(where.id) ?? null;
      }),
    },
    account: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        return { id: where.id, name: `Account ${where.id}` };
      }),
    },
    accountMembership: {
      findMany: jest.fn(async ({ where }: { where: { userId: string } }) => {
        return dbState.memberships
          .filter((m) => m.userId === where.userId)
          .map((m) => ({
            ...m,
            Account: { id: m.accountId, name: `Account ${m.accountId}` },
          }));
      }),
      findFirst: jest.fn(
        async ({ where }: { where: { userId: string; accountId: string } }) => {
          return (
            dbState.memberships.find(
              (m) => m.userId === where.userId && m.accountId === where.accountId,
            ) ?? null
          );
        },
      ),
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: { userId_accountId: { userId: string; accountId: string } };
        }) => {
          return (
            dbState.memberships.find(
              (m) =>
                m.userId === where.userId_accountId.userId &&
                m.accountId === where.userId_accountId.accountId,
            ) ?? null
          );
        },
      ),
    },
    gym: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        return dbState.gyms.get(where.id) ?? null;
      }),
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { id: string; accountId?: string; logoStorageKey?: string };
        }) => {
          const gym = dbState.gyms.get(where.id);
          if (!gym) return null;
          if (where.accountId && gym.accountId !== where.accountId) return null;
          if (where.logoStorageKey && gym.logoStorageKey !== where.logoStorageKey) {
            return null;
          }
          return { ...gym };
        },
      ),
      findMany: jest.fn(
        async ({ where }: { where: { accountId: string; id?: string } }) => {
          return [...dbState.gyms.values()].filter(
            (g) => g.accountId === where.accountId && (!where.id || g.id === where.id),
          );
        },
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; accountId: string; logoStorageKey: string | null };
          data: { logoStorageKey?: string | null };
        }) => {
          if (dbState.beforeGymUpdateMany) {
            const hook = dbState.beforeGymUpdateMany;
            dbState.beforeGymUpdateMany = null;
            hook();
          }
          if (dbState.failNextGymUpdate) {
            dbState.failNextGymUpdate = false;
            throw new Error("Simulated DB failure on gym update");
          }
          const gym = dbState.gyms.get(where.id);
          if (
            !gym ||
            gym.accountId !== where.accountId ||
            gym.logoStorageKey !== where.logoStorageKey
          ) {
            return { count: 0 };
          }
          Object.assign(gym, data);
          return { count: 1 };
        },
      ),
    },
    member: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { id: string; gymId: string; deletedAt: null };
        }) => {
          const m = dbState.members.get(where.id);
          if (!m || m.gymId !== where.gymId || m.deletedAt !== null) return null;
          return { ...m };
        },
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: {
            id: string;
            gymId: string;
            deletedAt: null;
            photo: string | null;
          };
          data: { photo?: string | null };
        }) => {
          if (dbState.beforeMemberUpdateMany) {
            const hook = dbState.beforeMemberUpdateMany;
            dbState.beforeMemberUpdateMany = null;
            hook();
          }
          if (dbState.failNextMemberUpdate) {
            dbState.failNextMemberUpdate = false;
            throw new Error("Simulated DB failure on member update");
          }
          const m = dbState.members.get(where.id);
          if (
            !m ||
            m.gymId !== where.gymId ||
            m.deletedAt !== where.deletedAt ||
            m.photo !== where.photo
          ) {
            return { count: 0 };
          }
          Object.assign(m, data);
          return { count: 1 };
        },
      ),
    },
    trainerClient: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { gymId: string; trainerId: string; memberId: string; isActive: boolean };
        }) => {
          return (
            dbState.trainerClients.find(
              (tc) =>
                tc.gymId === where.gymId &&
                tc.trainerId === where.trainerId &&
                tc.memberId === where.memberId &&
                tc.isActive === where.isActive,
            ) ?? null
          );
        },
      ),
    },
    saasUpiPayment: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { id: string; accountId: string; screenshotStorageKey: string };
        }) => {
          const p = dbState.saasPayments.get(where.id);
          if (
            !p ||
            p.accountId !== where.accountId ||
            p.screenshotStorageKey !== where.screenshotStorageKey
          ) {
            return null;
          }
          return p;
        },
      ),
    },
  },
}));

import {
  deleteMemberPhotoHandler,
  uploadMemberPhotoHandler,
} from "@/domains/members/handlers/member-photo";
import { generateMemberPhotoHandler } from "@/domains/members/handlers/member-photo-generate";
import { getMemberHandler } from "@/domains/members/handlers/get-member";
import {
  deleteGymLogoHandler,
  uploadGymLogoHandler,
} from "@/domains/tenancy/handlers/gym-logo";
import { createSignedStorageUrlHandler } from "@/domains/tenancy/handlers/storage-signed-url";

function makeInMemoryStorageAdapter(): {
  adapter: PrivateStorageAdapter;
  objects: Map<string, { body: Buffer; contentType: string }>;
  uploadMock: jest.Mock;
  signMock: jest.Mock;
  deleteMock: jest.Mock;
} {
  const objects = new Map<string, { body: Buffer; contentType: string }>();

  const uploadMock = jest.fn(async ({ key, body, contentType }) => {
    objects.set(key, { body, contentType });
    return { bucket: "gymos-private", key, contentType, sizeBytes: body.byteLength };
  });

  const signMock = jest.fn(async ({ key, expiresInSeconds = 120 }) => ({
    key,
    url: `https://signed.example/gymos-private/${key}?exp=${expiresInSeconds}`,
    expiresInSeconds,
    expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
  }));

  const deleteMock = jest.fn(async ({ key }) => {
    objects.delete(key);
  });

  return {
    objects,
    uploadMock,
    signMock,
    deleteMock,
    adapter: {
      providerName: "mock-private",
      uploadPrivateObject: uploadMock,
      createSignedReadUrl: signMock,
      deletePrivateObject: deleteMock,
    },
  };
}

function makeUploadRequest(
  url: string,
  formFields: Record<string, string | File>,
  headers?: Record<string, string>,
): NextRequest {
  const form = new FormData();
  for (const [k, v] of Object.entries(formFields)) {
    form.append(k, v);
  }
  return new NextRequest(url, {
    method: "POST",
    headers,
    body: form,
  });
}

describe("Phase D2 Multi-Tenant Storage Security & Compatibility", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    dbState.users.clear();
    dbState.gyms.clear();
    dbState.members.clear();
    dbState.memberships = [];
    dbState.trainerClients = [];
    dbState.saasPayments.clear();
    dbState.failNextMemberUpdate = false;
    dbState.failNextGymUpdate = false;
    dbState.beforeMemberUpdateMany = null;
    dbState.beforeGymUpdateMany = null;

    dbState.gyms.set("gym-a1", { id: "gym-a1", accountId: "acc-a", logoStorageKey: null });
    dbState.gyms.set("gym-a2", { id: "gym-a2", accountId: "acc-a", logoStorageKey: null });
    dbState.gyms.set("gym-b1", { id: "gym-b1", accountId: "acc-b", logoStorageKey: null });

    dbState.members.set("mem-a1", {
      id: "mem-a1",
      gymId: "gym-a1",
      name: "Alice",
      photo: null,
      deletedAt: null,
    });
    dbState.members.set("mem-b1", {
      id: "mem-b1",
      gymId: "gym-b1",
      name: "Bob",
      photo: null,
      deletedAt: null,
    });

    dbState.users.set("owner-a", {
      id: "owner-a",
      isActive: true,
      isSuperAdmin: false,
      accountId: "acc-a",
    });
    dbState.users.set("branch-mgr-a1", {
      id: "branch-mgr-a1",
      isActive: true,
      isSuperAdmin: false,
      accountId: "acc-a",
    });
    dbState.users.set("staff-a1", {
      id: "staff-a1",
      isActive: true,
      isSuperAdmin: false,
      accountId: "acc-a",
    });
    dbState.users.set("trainer-a1", {
      id: "trainer-a1",
      isActive: true,
      isSuperAdmin: false,
      accountId: "acc-a",
    });
    dbState.users.set("owner-b", {
      id: "owner-b",
      isActive: true,
      isSuperAdmin: false,
      accountId: "acc-b",
    });
    dbState.users.set("foreign-admin-b", {
      id: "foreign-admin-b",
      isActive: true,
      isSuperAdmin: false,
      accountId: "acc-b",
    });
    dbState.users.set("super-admin", {
      id: "super-admin",
      isActive: true,
      isSuperAdmin: true,
      accountId: null,
    });

    dbState.memberships.push(
      { userId: "owner-a", accountId: "acc-a", gymId: null, role: "OWNER", isActive: true },
      { userId: "branch-mgr-a1", accountId: "acc-a", gymId: "gym-a1", role: "MANAGER", isActive: true },
      { userId: "staff-a1", accountId: "acc-a", gymId: "gym-a1", role: "STAFF", isActive: true },
      { userId: "trainer-a1", accountId: "acc-a", gymId: "gym-a1", role: "TRAINER", isActive: true },
      { userId: "owner-b", accountId: "acc-b", gymId: null, role: "OWNER", isActive: true },
    );

    dbState.session = {
      user: { id: "owner-a", role: "ADMIN", isSuperAdmin: false, mustChangePassword: false },
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("uploads member photo into tenant-namespaced private storage and rejects accountId and gymId injection", async () => {
    const store = makeInMemoryStorageAdapter();
    const file = new File([VALID_PNG], "../../evil-avatar.png", { type: "image/png" });

    const injectedFields: Array<Record<string, string>> = [
      { accountId: "acc-b" },
      { gymId: "gym-b1" },
    ];
    for (const injected of injectedFields) {
      const spoofRes = await uploadMemberPhotoHandler(
        makeUploadRequest("https://app.gymos.in/api/members/photo", {
          memberId: "mem-a1",
          file,
          ...injected,
        }),
        store.adapter,
      );
      expect(spoofRes.status).toBe(400);
      expect(store.objects.size).toBe(0);
    }

    const res = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", {
        memberId: "mem-a1",
        file,
      }),
      store.adapter,
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.storageKey).toMatch(
      /^accounts\/acc-a\/gyms\/gym-a1\/members\/mem-a1\/[a-f0-9-]+\.png$/,
    );
    expect(body.photo).toContain("https://signed.example/gymos-private/");
    expect(dbState.members.get("mem-a1")?.photo).toBe(
      encodePrivateStorageRef(body.storageKey),
    );
    expect(store.objects.has(body.storageKey)).toBe(true);
  });

  it("blocks unauthorized upload (unauthenticated, STAFF, cross-tenant, unassigned trainer)", async () => {
    const store = makeInMemoryStorageAdapter();
    const file = new File([VALID_PNG], "photo.png", { type: "image/png" });

    dbState.session = null;
    const unauth = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-a1", file }),
      store.adapter,
    );
    expect(unauth.status).toBe(401);

    dbState.session = { user: { id: "staff-a1", role: "SUB_ADMIN" } };
    const staffDenied = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-a1", file }),
      store.adapter,
    );
    expect(staffDenied.status).toBe(403);

    dbState.session = { user: { id: "trainer-a1", role: "SUB_ADMIN" } };
    const trainerDenied = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-a1", file }),
      store.adapter,
    );
    expect(trainerDenied.status).toBe(403);

    dbState.session = { user: { id: "owner-b", role: "ADMIN" } };
    const crossTenant = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-a1", file }),
      store.adapter,
    );
    expect(crossTenant.status).toBe(404);
    expect(store.objects.size).toBe(0);
  });

  it("rejects oversized Content-Length before formData parsing, oversized File before arrayBuffer, and validates missing Content-Length safely", async () => {
    const store = makeInMemoryStorageAdapter();
    const smallFile = new File([VALID_PNG], "photo.png", { type: "image/png" });

    // 1. Oversized Content-Length rejected BEFORE formData() runs
    const oversizedReq = new NextRequest("https://app.gymos.in/api/members/photo", {
      method: "POST",
      headers: { "content-length": String(10 * 1024 * 1024) },
      body: "stub",
    });
    const formDataSpy = jest.spyOn(oversizedReq, "formData");
    const clRes = await uploadMemberPhotoHandler(oversizedReq, store.adapter);
    expect(clRes.status).toBe(413);
    expect(formDataSpy).not.toHaveBeenCalled();

    // 2. Oversized File rejected BEFORE file.arrayBuffer() runs
    const bigBlob = Buffer.concat([VALID_PNG, Buffer.alloc(600_000)]);
    const bigFile = new File([bigBlob], "big.png", { type: "image/png" });
    const abSpy = jest.spyOn(bigFile, "arrayBuffer");
    const metaReq = {
      headers: new Headers(),
      nextUrl: new URL("https://app.gymos.in/api/members/photo"),
      cookies: oversizedReq.cookies,
      formData: async () => {
        const fd = new FormData();
        fd.append("memberId", "mem-a1");
        fd.append("file", bigFile);
        return fd;
      },
    } as unknown as NextRequest;

    const fileSizeRes = await uploadMemberPhotoHandler(metaReq, store.adapter);
    expect(fileSizeRes.status).toBe(400);
    expect(abSpy).not.toHaveBeenCalled();

    // 3. Missing Content-Length still allows valid small upload and validates buffer safely
    const noClReq = new NextRequest("https://app.gymos.in/api/members/photo", {
      method: "POST",
      body: (() => {
        const fd = new FormData();
        fd.append("memberId", "mem-a1");
        fd.append("file", smallFile);
        return fd;
      })(),
    });
    const okRes = await uploadMemberPhotoHandler(noClReq, store.adapter);
    expect(okRes.status).toBe(200);
  });

  it("denies cross-account and cross-gym signed read URLs and enforces TRAINER assignment", async () => {
    const store = makeInMemoryStorageAdapter();
    const file = new File([VALID_PNG], "photo.png", { type: "image/png" });

    dbState.session = { user: { id: "owner-b", role: "ADMIN" } };
    const upB = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-b1", file }),
      store.adapter,
    );
    const { storageKey: keyB } = await upB.json();

    dbState.session = { user: { id: "owner-a", role: "ADMIN" } };
    const crossAccRead = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: keyB }),
      }),
      store.adapter,
    );
    expect(crossAccRead.status).toBe(403);

    const logoRes = await uploadGymLogoHandler(
      makeUploadRequest("https://app.gymos.in/api/gym/logo?gymId=gym-a2", { file }),
      store.adapter,
    );
    expect(logoRes.status).toBe(200);
    const { logoStorageKey: logoA2 } = await logoRes.json();

    dbState.session = { user: { id: "branch-mgr-a1", role: "SUB_ADMIN" } };
    const crossGymRead = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: logoA2 }),
      }),
      store.adapter,
    );
    expect(crossGymRead.status).toBe(403);

    dbState.session = { user: { id: "owner-a", role: "ADMIN" } };
    const upA1 = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-a1", file }),
      store.adapter,
    );
    const { storageKey: keyA1 } = await upA1.json();

    dbState.session = { user: { id: "trainer-a1", role: "SUB_ADMIN" } };
    const unassignedRead = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: keyA1 }),
      }),
      store.adapter,
    );
    expect(unassignedRead.status).toBe(403);

    dbState.trainerClients.push({
      gymId: "gym-a1",
      trainerId: "trainer-a1",
      memberId: "mem-a1",
      isActive: true,
    });
    const assignedRead = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: keyA1, expiresInSeconds: 180 }),
      }),
      store.adapter,
    );
    expect(assignedRead.status).toBe(200);
    expect((await assignedRead.json()).expiresInSeconds).toBe(180);
  });

  it("handles concurrent delete vs upload safely without clearing a newer replacement", async () => {
    const store = makeInMemoryStorageAdapter();
    const file = new File([VALID_PNG], "photo.png", { type: "image/png" });

    const up1 = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-a1", file }),
      store.adapter,
    );
    const { storageKey: oldKey } = await up1.json();

    const newerKey =
      "accounts/acc-a/gyms/gym-a1/members/mem-a1/99999999-9999-4999-8999-999999999999.png";
    store.objects.set(newerKey, { body: VALID_PNG, contentType: "image/png" });

    // Simulate concurrent upload updating DB right before deleteMemberPhotoService runs updateMany
    dbState.beforeMemberUpdateMany = () => {
      dbState.members.get("mem-a1")!.photo = encodePrivateStorageRef(newerKey);
    };

    const delRes = await deleteMemberPhotoHandler(
      new NextRequest("https://app.gymos.in/api/members/photo", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberId: "mem-a1" }),
      }),
      store.adapter,
    );

    expect(delRes.status).toBe(409);
    expect(dbState.members.get("mem-a1")?.photo).toBe(
      encodePrivateStorageRef(newerKey),
    );
    expect(store.objects.has(newerKey)).toBe(true);
    expect(store.objects.has(oldKey)).toBe(true);
    expect(store.deleteMock).not.toHaveBeenCalled();

    // Same concurrency protection on deleteGymLogoHandler
    const upLogo = await uploadGymLogoHandler(
      makeUploadRequest("https://app.gymos.in/api/gym/logo", { file }),
      store.adapter,
    );
    const { logoStorageKey: oldLogo } = await upLogo.json();
    const newerLogo =
      "accounts/acc-a/gyms/gym-a1/logos/88888888-8888-4888-8888-888888888888.png";
    store.objects.set(newerLogo, { body: VALID_PNG, contentType: "image/png" });

    dbState.beforeGymUpdateMany = () => {
      dbState.gyms.get("gym-a1")!.logoStorageKey = newerLogo;
    };

    const delLogoRes = await deleteGymLogoHandler(
      new NextRequest("https://app.gymos.in/api/gym/logo", { method: "DELETE" }),
      store.adapter,
    );
    expect(delLogoRes.status).toBe(409);
    expect(dbState.gyms.get("gym-a1")?.logoStorageKey).toBe(newerLogo);
    expect(store.objects.has(oldLogo)).toBe(true);
    expect(store.objects.has(newerLogo)).toBe(true);
  });

  it("logs cleanup failure safely without breaking DB consistency after successful conditional delete", async () => {
    const store = makeInMemoryStorageAdapter();
    const file = new File([VALID_PNG], "photo.png", { type: "image/png" });

    const up = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-a1", file }),
      store.adapter,
    );
    const { storageKey } = await up.json();

    store.deleteMock.mockRejectedValueOnce(new Error("Upstream storage transient 503"));

    const delRes = await deleteMemberPhotoHandler(
      new NextRequest("https://app.gymos.in/api/members/photo", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberId: "mem-a1" }),
      }),
      store.adapter,
    );

    expect(delRes.status).toBe(200);
    expect(dbState.members.get("mem-a1")?.photo).toBeNull();
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "Private storage object cleanup failed; orphan reconciliation required",
      expect.objectContaining({
        expectedAccountId: "acc-a",
        expectedGymId: "gym-a1",
        key: storageKey,
      }),
    );
  });

  it("cleans up old private photo only within tenant scope during generateMemberPhotoHandler", async () => {
    const store = makeInMemoryStorageAdapter();
    const file = new File([VALID_PNG], "photo.png", { type: "image/png" });

    const up = await uploadMemberPhotoHandler(
      makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-a1", file }),
      store.adapter,
    );
    const { storageKey } = await up.json();
    expect(store.objects.has(storageKey)).toBe(true);

    const genRes = await generateMemberPhotoHandler(
      new NextRequest("https://app.gymos.in/api/members/photo/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberId: "mem-a1" }),
      }),
      store.adapter,
    );
    expect(genRes.status).toBe(200);
    expect((await genRes.json()).photo).toContain("https://api.dicebear.com/");
    expect(store.objects.has(storageKey)).toBe(false);

    // Cross-tenant key planted on member must NEVER be deleted during avatar generation
    const foreignKey =
      "accounts/acc-b/gyms/gym-b1/members/mem-b1/11111111-1111-4111-8111-111111111111.png";
    store.objects.set(foreignKey, { body: VALID_PNG, contentType: "image/png" });
    dbState.members.get("mem-a1")!.photo = encodePrivateStorageRef(foreignKey);

    const genForeign = await generateMemberPhotoHandler(
      new NextRequest("https://app.gymos.in/api/members/photo/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberId: "mem-a1" }),
      }),
      store.adapter,
    );
    expect(genForeign.status).toBe(200);
    expect(store.objects.has(foreignKey)).toBe(true);
  });

  it("denies foreign-account ADMIN access to saas_upi_proof while allowing account OWNER and Super Admin", async () => {
    const store = makeInMemoryStorageAdapter();
    const proofKey =
      "accounts/acc-a/saas-upi/pay-1/12345678-1234-1234-1234-1234567890ab.png";
    dbState.saasPayments.set("pay-1", {
      id: "pay-1",
      accountId: "acc-a",
      screenshotStorageKey: proofKey,
    });

    // Foreign user with legacy role ADMIN on another account (no membership in acc-a) MUST be denied
    dbState.session = {
      user: { id: "foreign-admin-b", role: "ADMIN", isSuperAdmin: false },
    };
    const foreignAdminRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: proofKey }),
      }),
      store.adapter,
    );
    expect(foreignAdminRes.status).toBe(403);

    // Foreign account OWNER (acc-b) denied
    dbState.session = { user: { id: "owner-b", role: "ADMIN", isSuperAdmin: false } };
    const foreignOwnerRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: proofKey }),
      }),
      store.adapter,
    );
    expect(foreignOwnerRes.status).toBe(403);

    // Branch MANAGER inside acc-a denied
    dbState.session = { user: { id: "branch-mgr-a1", role: "SUB_ADMIN" } };
    const mgrRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: proofKey }),
      }),
      store.adapter,
    );
    expect(mgrRes.status).toBe(403);

    // Account OWNER of acc-a allowed
    dbState.session = { user: { id: "owner-a", role: "ADMIN", isSuperAdmin: false } };
    const ownerRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: proofKey }),
      }),
      store.adapter,
    );
    expect(ownerRes.status).toBe(200);

    // Super Admin allowed
    dbState.session = { user: { id: "super-admin", role: "ADMIN", isSuperAdmin: true } };
    const saRes = await createSignedStorageUrlHandler(
      new NextRequest("https://app.gymos.in/api/storage/signed-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: proofKey }),
      }),
      store.adapter,
    );
    expect(saRes.status).toBe(200);
  });

  it("cleans up orphaned storage object when database persistence fails after upload", async () => {
    const store = makeInMemoryStorageAdapter();
    const file = new File([VALID_PNG], "photo.png", { type: "image/png" });
    dbState.failNextMemberUpdate = true;

    await expect(
      uploadMemberPhotoHandler(
        makeUploadRequest("https://app.gymos.in/api/members/photo", { memberId: "mem-a1", file }),
        store.adapter,
      ),
    ).rejects.toThrow("Simulated DB failure on member update");

    expect(store.uploadMock).toHaveBeenCalledTimes(1);
    expect(store.deleteMock).toHaveBeenCalledTimes(1);
    expect(store.objects.size).toBe(0);
    expect(dbState.members.get("mem-a1")?.photo).toBeNull();
  });

  it("fails closed when private storage env configuration is missing during upload", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const file = new File([VALID_PNG], "logo.png", { type: "image/png" });
    const res = await uploadGymLogoHandler(
      makeUploadRequest("https://app.gymos.in/api/gym/logo", { file }),
    );
    expect(res.status).toBe(503);
    expect(dbState.gyms.get("gym-a1")?.logoStorageKey).toBeNull();
  });

  it("returns safe API error in getMemberHandler for invalid cross-tenant StorageError and preserves legacy photos", async () => {
    const legacyDataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const httpsAvatar = "https://api.dicebear.com/9.x/initials/svg?seed=Alice";
    dbState.members.set("mem-legacy", {
      id: "mem-legacy",
      gymId: "gym-a1",
      name: "Legacy Member",
      photo: legacyDataUrl,
      deletedAt: null,
    });
    dbState.members.set("mem-https", {
      id: "mem-https",
      gymId: "gym-a1",
      name: "HTTPS Member",
      photo: httpsAvatar,
      deletedAt: null,
    });
    dbState.members.set("mem-tampered", {
      id: "mem-tampered",
      gymId: "gym-a1",
      name: "Tampered Member",
      photo:
        "storage:accounts/acc-b/gyms/gym-b1/members/mem-b1/12345678-1234-1234-1234-1234567890ab.png",
      deletedAt: null,
    });

    const fakeQueries = {
      getMemberApiDetail: jest.fn(async (id: string, gymId: string) => {
        const m = dbState.members.get(id);
        return m && m.gymId === gymId ? { ...m, Membership: [], Payment: [], Reminder: [] } : null;
      }),
    };

    const resData = await getMemberHandler(
      new NextRequest("https://app.gymos.in/api/members/mem-legacy"),
      { id: "mem-legacy" },
      fakeQueries as never,
    );
    expect(resData.status).toBe(200);
    expect((await resData.json()).photo).toBe(legacyDataUrl);

    const resHttps = await getMemberHandler(
      new NextRequest("https://app.gymos.in/api/members/mem-https"),
      { id: "mem-https" },
      fakeQueries as never,
    );
    expect(resHttps.status).toBe(200);
    expect((await resHttps.json()).photo).toBe(httpsAvatar);

    const resTampered = await getMemberHandler(
      new NextRequest("https://app.gymos.in/api/members/mem-tampered"),
      { id: "mem-tampered" },
      fakeQueries as never,
    );
    expect(resTampered.status).toBe(403);
    const bodyTampered = await resTampered.json();
    expect(bodyTampered.code).toBe("FORBIDDEN");
    expect(JSON.stringify(bodyTampered)).not.toContain("acc-b");
  });
});
