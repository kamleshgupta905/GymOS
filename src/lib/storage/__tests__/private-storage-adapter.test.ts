import {
  clampSignedUrlTtl,
  getPrivateStorageConfig,
  SupabasePrivateStorageAdapter,
} from "@/lib/storage/private-storage";
import {
  buildTenantObjectKey,
  parseTenantStorageKey,
} from "@/lib/storage/object-keys";
import { StorageError } from "@/lib/storage/types";
import {
  detectMagicMimeType,
  normalizeSafeFilename,
  validateUploadFile,
} from "@/lib/storage/validation";
import { validateServerEnv } from "@/lib/security/env";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const VALID_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const VALID_GIF = Buffer.from("GIF89a\x01\x00\x01\x00", "binary");
const VALID_PDF = Buffer.from("%PDF-1.7\n", "binary");

describe("Phase D2 Private Storage Adapter & Validation", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.valid_service_role_key_placeholder_32";
    process.env.SUPABASE_STORAGE_BUCKET = "gymos-private";
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("fails closed when storage configuration is missing or invalid (never falls back to public storage)", () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(() => getPrivateStorageConfig()).toThrow(StorageError);
    try {
      getPrivateStorageConfig();
    } catch (e) {
      expect(e).toMatchObject({ code: "STORAGE_NOT_CONFIGURED", statusCode: 503 });
    }

    process.env.SUPABASE_SERVICE_ROLE_KEY = "replace-with-key-placeholder";
    expect(() => getPrivateStorageConfig()).toThrow(StorageError);

    process.env.SUPABASE_SERVICE_ROLE_KEY =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.valid_service_role_key_placeholder_32";
    process.env.SUPABASE_STORAGE_BUCKET = "invalid/bucket name";
    expect(() => getPrivateStorageConfig()).toThrow(StorageError);

    process.env.SUPABASE_STORAGE_BUCKET = "gymos-private";
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://insecure.supabase.co";
    expect(() => getPrivateStorageConfig()).toThrow(StorageError);
  });

  it("uploads private objects, clamps signed URL expiry (60s-300s), and never uses public URLs", async () => {
    const uploadMock = jest.fn(async () => ({ error: null }));
    const createSignedUrlMock = jest.fn(async (_key: string, ttl: number) => ({
      data: { signedUrl: `https://proj.supabase.co/storage/v1/object/sign/gymos-private/${_key}?token=sig&ttl=${ttl}` },
      error: null,
    }));
    const removeMock = jest.fn(async () => ({ error: null }));
    const getPublicUrlMock = jest.fn();

    const fakeClient = {
      storage: {
        from: jest.fn(() => ({
          upload: uploadMock,
          createSignedUrl: createSignedUrlMock,
          remove: removeMock,
          getPublicUrl: getPublicUrlMock,
        })),
      },
    };

    const adapter = new SupabasePrivateStorageAdapter({
      client: fakeClient as never,
    });

    const key = buildTenantObjectKey({
      kind: "member_photo",
      accountId: "acc-1",
      gymId: "gym-1",
      entityId: "mem-1",
      extension: "png",
    });

    const uploaded = await adapter.uploadPrivateObject({
      key,
      body: VALID_PNG,
      contentType: "image/png",
    });
    expect(uploaded).toMatchObject({
      bucket: "gymos-private",
      key,
      contentType: "image/png",
      sizeBytes: VALID_PNG.byteLength,
    });
    expect(uploadMock).toHaveBeenCalledWith(
      key,
      VALID_PNG,
      expect.objectContaining({ upsert: false, contentType: "image/png" }),
    );

    expect(clampSignedUrlTtl(5)).toBe(60);
    expect(clampSignedUrlTtl(86_400)).toBe(300);

    const signedShort = await adapter.createSignedReadUrl({
      key,
      expiresInSeconds: 5,
    });
    expect(signedShort.expiresInSeconds).toBe(60);

    const signedLong = await adapter.createSignedReadUrl({
      key,
      expiresInSeconds: 99_999,
    });
    expect(signedLong.expiresInSeconds).toBe(300);

    await adapter.deletePrivateObject({ key });
    expect(removeMock).toHaveBeenCalledWith([key]);
    expect(getPublicUrlMock).not.toHaveBeenCalled();
  });

  it("maps storage timeouts cleanly to STORAGE_TIMEOUT (504)", async () => {
    const abortErr = new Error("Request aborted due to timeout");
    abortErr.name = "AbortError";

    const fakeClient = {
      storage: {
        from: () => ({
          upload: jest.fn(async () => {
            throw abortErr;
          }),
          createSignedUrl: jest.fn(),
          remove: jest.fn(),
        }),
      },
    };

    const adapter = new SupabasePrivateStorageAdapter({
      client: fakeClient as never,
    });

    const key = buildTenantObjectKey({
      kind: "gym_logo",
      accountId: "acc-1",
      gymId: "gym-1",
      extension: "png",
    });

    await expect(
      adapter.uploadPrivateObject({
        key,
        body: VALID_PNG,
        contentType: "image/png",
      }),
    ).rejects.toMatchObject({ code: "STORAGE_TIMEOUT", statusCode: 504 });
  });

  it("rejects invalid MIME types, spoofed magic bytes, and oversized files", () => {
    const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(detectMagicMimeType(svgPayload)).toBeNull();
    expect(() =>
      validateUploadFile({
        bytes: svgPayload,
        declaredMimeType: "image/svg+xml",
        fileName: "xss.svg",
        kind: "member_photo",
      }),
    ).toThrow(StorageError);

    // HTML spoofed as image/png
    expect(() =>
      validateUploadFile({
        bytes: Buffer.from("<html><body>hack</body></html>"),
        declaredMimeType: "image/png",
        fileName: "avatar.png",
        kind: "member_photo",
      }),
    ).toThrow(StorageError);

    // JPEG content claiming image/png
    expect(() =>
      validateUploadFile({
        bytes: VALID_JPEG,
        declaredMimeType: "image/png",
        fileName: "mismatch.png",
        kind: "member_photo",
      }),
    ).toThrow(StorageError);

    // Empty file
    expect(() =>
      validateUploadFile({
        bytes: Buffer.alloc(0),
        declaredMimeType: "image/png",
        fileName: "empty.png",
        kind: "member_photo",
      }),
    ).toThrow(StorageError);

    // Oversized member photo (>512KB)
    const oversized = Buffer.concat([VALID_PNG, Buffer.alloc(600_000)]);
    expect(() =>
      validateUploadFile({
        bytes: oversized,
        declaredMimeType: "image/png",
        fileName: "big.png",
        kind: "member_photo",
      }),
    ).toThrow(StorageError);

    // Valid WebP, GIF (member_photo), and PDF (tenant_document), plus strict category rejection
    expect(
      validateUploadFile({
        bytes: VALID_WEBP,
        declaredMimeType: "image/webp",
        fileName: "ok.webp",
        kind: "gym_logo",
      }).extension,
    ).toBe("webp");

    expect(
      validateUploadFile({
        bytes: VALID_GIF,
        declaredMimeType: "image/gif",
        fileName: "ok.gif",
        kind: "member_photo",
      }).extension,
    ).toBe("gif");

    expect(() =>
      validateUploadFile({
        bytes: VALID_GIF,
        declaredMimeType: "image/gif",
        fileName: "nope.gif",
        kind: "gym_logo",
      }),
    ).toThrow(StorageError);

    expect(
      validateUploadFile({
        bytes: VALID_PDF,
        declaredMimeType: "application/pdf",
        fileName: "waiver.pdf",
        kind: "tenant_document",
      }).extension,
    ).toBe("pdf");
  });

  it("normalizes malicious filenames and rejects traversal object keys", () => {
    expect(normalizeSafeFilename("../../etc/passwd.png")).toBe("passwd");
    expect(normalizeSafeFilename("C:\\Windows\\System32\\CON.exe")).toBe("upload");
    expect(normalizeSafeFilename("\u202eevil\0avatar.png")).toBe("evilavatar");

    for (const badKey of [
      "../accounts/acc-1/gyms/gym-1/logos/12345678.png",
      "/accounts/acc-1/gyms/gym-1/logos/12345678.png",
      "accounts/acc-1/gyms/gym-1/logos/%2e%2e/12345678.png",
      "accounts/acc-1/gyms/gym-1/logos/12345678.svg",
      "public/gym-1/logos/12345678.png",
      "accounts\\acc-1\\gyms\\gym-1\\logos\\12345678.png",
    ]) {
      expect(() => parseTenantStorageKey(badKey)).toThrow(StorageError);
    }
  });

  it("validateServerEnv rejects invalid SUPABASE_STORAGE_BUCKET and non-https URL in production", () => {
    const mutableEnv = process.env as Record<string, string | undefined>;
    mutableEnv.NODE_ENV = "production";
    mutableEnv.DATABASE_URL = "postgresql://u:p@db.example.com:5432/gymos";
    mutableEnv.NEXTAUTH_SECRET = "very-strong-nextauth-secret-32-chars!!";
    mutableEnv.NEXTAUTH_URL = "https://app.gymos.in";
    mutableEnv.CRON_SECRET = "very-strong-cron-secret-32-chars!!";
    mutableEnv.ENABLE_PUBLIC_DEMO = "false";
    mutableEnv.ALLOW_DEMO_ACCOUNT_AUTO_LINK = "false";
    mutableEnv.NEXT_PUBLIC_SUPABASE_URL = "http://bad.supabase.co";
    mutableEnv.SUPABASE_STORAGE_BUCKET = "bad/bucket";

    const res = validateServerEnv();
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("NEXT_PUBLIC_SUPABASE_URL"))).toBe(true);
    expect(res.errors.some((e) => e.includes("SUPABASE_STORAGE_BUCKET"))).toBe(true);
  });
});
