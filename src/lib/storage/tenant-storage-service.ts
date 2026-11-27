import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import { ApiErrors, errorResponse } from "@/lib/api-response";
import { getEffectiveRoleForGym } from "@/lib/account-scope";
import { userCanAccessGym } from "@/lib/gym-scope";
import { PermissionError, requirePermission } from "@/lib/permissions";
import {
  requireAuthorizedGymContext,
  trainerHasAssignedMember,
} from "@/lib/rbac/route-guard";
import {
  buildTenantObjectKey,
  encodePrivateStorageRef,
  extractPrivateStorageKey,
  parseTenantStorageKey,
} from "./object-keys";
import {
  clampSignedUrlTtl,
  getPrivateStorageAdapter,
} from "./private-storage";
import {
  STORAGE_ASSET_POLICIES,
  StorageError,
  type PrivateStorageAdapter,
  type SignedStorageUrl,
  type StorageAssetKind,
} from "./types";
import { validateUploadFile } from "./validation";

const logger = createLogger("tenant-storage");

export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export function toStorageErrorResponse(err: unknown): NextResponse {
  if (err instanceof StorageError) {
    switch (err.code) {
      case "STORAGE_VALIDATION_ERROR":
        return ApiErrors.validationError(err.message);
      case "STORAGE_ACCESS_DENIED":
        return ApiErrors.forbidden(err.message);
      case "STORAGE_NOT_FOUND":
        return ApiErrors.notFound("File");
      case "STORAGE_NOT_CONFIGURED":
      case "STORAGE_TIMEOUT":
      case "STORAGE_UPSTREAM_ERROR":
        return errorResponse(err.message, "INTERNAL_ERROR", err.statusCode);
    }
  }
  throw err;
}

function checkMultipartContentLength(
  request: NextRequest,
  maxFileBytes: number,
): NextResponse | null {
  const rawLen = request.headers.get("content-length");
  if (!rawLen) return null;

  const trimmed = rawLen.trim();
  if (!/^\d+$/.test(trimmed)) {
    return ApiErrors.badRequest("Invalid Content-Length header");
  }

  const contentLength = Number(trimmed);
  if (contentLength > maxFileBytes + MULTIPART_OVERHEAD_BYTES) {
    return errorResponse(
      `Request body exceeds maximum upload size of ${Math.round(maxFileBytes / 1024)}KB`,
      "VALIDATION_ERROR",
      413,
    );
  }
  return null;
}

function checkFileMetadataSize(
  file: File,
  kind: StorageAssetKind,
): NextResponse | null {
  const policy = STORAGE_ASSET_POLICIES[kind];
  if (file.size <= 0) {
    return ApiErrors.validationError("Uploaded file is empty");
  }
  if (file.size > policy.maxBytes) {
    const limitKb = Math.round(policy.maxBytes / 1024);
    return ApiErrors.validationError(
      `File exceeds maximum allowed size of ${limitKb}KB`,
    );
  }
  return null;
}

async function resolveGymAccountId(gymId: string): Promise<string> {
  const gym = await prisma.gym.findFirst({
    where: { id: gymId },
    select: { accountId: true },
  });
  if (!gym) {
    throw new StorageError("STORAGE_NOT_FOUND", "Gym not found", 404);
  }
  return gym.accountId;
}

export async function cleanupReplacedTenantObject(params: {
  adapter: PrivateStorageAdapter;
  key: string | null;
  expectedAccountId: string;
  expectedGymId: string;
  expectedKind?: "member_photo" | "gym_logo" | "tenant_document";
  expectedEntityId?: string;
}): Promise<void> {
  if (!params.key) return;
  try {
    const parsed = parseTenantStorageKey(params.key);
    if (
      parsed.accountId !== params.expectedAccountId ||
      !("gymId" in parsed) ||
      parsed.gymId !== params.expectedGymId ||
      (params.expectedKind && parsed.kind !== params.expectedKind) ||
      (params.expectedEntityId &&
        "entityId" in parsed &&
        parsed.entityId !== params.expectedEntityId)
    ) {
      logger.warn("Skipped cleanup of out-of-scope storage key", {
        expectedAccountId: params.expectedAccountId,
        expectedGymId: params.expectedGymId,
      });
      return;
    }
    await params.adapter.deletePrivateObject({ key: parsed.key });
  } catch (err) {
    logger.warn("Private storage object cleanup failed; orphan reconciliation required", {
      expectedAccountId: params.expectedAccountId,
      expectedGymId: params.expectedGymId,
      key: params.key,
      reason: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function uploadMemberPhotoService(params: {
  request: NextRequest;
  adapter?: PrivateStorageAdapter;
}): Promise<NextResponse> {
  const authCtx = await requireAuthorizedGymContext(params.request, {
    permission: "canEditMembers",
  });
  if (authCtx instanceof NextResponse) return authCtx;

  const sizeLimitError = checkMultipartContentLength(
    params.request,
    STORAGE_ASSET_POLICIES.member_photo.maxBytes,
  );
  if (sizeLimitError) return sizeLimitError;

  const form = await params.request.formData().catch(() => null);
  if (!form) {
    return ApiErrors.badRequest("Invalid multipart form payload");
  }

  if (form.has("accountId") || form.has("gymId")) {
    return ApiErrors.validationError(
      "Tenant identifiers cannot be injected via upload form fields",
    );
  }

  const memberId = String(form.get("memberId") ?? "").trim();
  const file = form.get("file");

  if (!memberId) return ApiErrors.badRequest("memberId is required");
  if (!(file instanceof File)) return ApiErrors.badRequest("file is required");

  if (authCtx.isTrainer) {
    const assigned = await trainerHasAssignedMember(
      authCtx.gymId,
      authCtx.session.user.id,
      memberId,
    );
    if (!assigned) {
      return ApiErrors.forbidden("Trainers can only access assigned clients");
    }
  }

  const metaError = checkFileMetadataSize(file, "member_photo");
  if (metaError) return metaError;

  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId: authCtx.gymId, deletedAt: null },
    select: { id: true, photo: true },
  });
  if (!member) {
    return ApiErrors.notFound("Member");
  }

  try {
    const adapter = params.adapter ?? getPrivateStorageAdapter();
    const accountId = await resolveGymAccountId(authCtx.gymId);
    const bytes = Buffer.from(await file.arrayBuffer());
    const validated = validateUploadFile({
      bytes,
      declaredMimeType: file.type,
      fileName: file.name,
      kind: "member_photo",
    });

    const key = buildTenantObjectKey({
      kind: "member_photo",
      accountId,
      gymId: authCtx.gymId,
      entityId: member.id,
      extension: validated.extension,
    });

    await adapter.uploadPrivateObject({
      key,
      body: bytes,
      contentType: validated.contentType,
    });

    const storageRef = encodePrivateStorageRef(key);
    let updatedCount = 0;
    try {
      const updated = await prisma.member.updateMany({
        where: {
          id: member.id,
          gymId: authCtx.gymId,
          deletedAt: null,
          photo: member.photo,
        },
        data: { photo: storageRef },
      });
      updatedCount = updated.count;
    } catch (dbErr) {
      await cleanupReplacedTenantObject({
        adapter,
        key,
        expectedAccountId: accountId,
        expectedGymId: authCtx.gymId,
        expectedKind: "member_photo",
        expectedEntityId: member.id,
      });
      throw dbErr;
    }

    if (updatedCount === 0) {
      await cleanupReplacedTenantObject({
        adapter,
        key,
        expectedAccountId: accountId,
        expectedGymId: authCtx.gymId,
        expectedKind: "member_photo",
        expectedEntityId: member.id,
      });
      return ApiErrors.conflict(
        "Member photo was modified concurrently; please retry",
      );
    }

    const oldKey = extractPrivateStorageKey(member.photo);
    if (oldKey && oldKey !== key) {
      await cleanupReplacedTenantObject({
        adapter,
        key: oldKey,
        expectedAccountId: accountId,
        expectedGymId: authCtx.gymId,
        expectedKind: "member_photo",
        expectedEntityId: member.id,
      });
    }

    const signed = await adapter.createSignedReadUrl({
      key,
      expiresInSeconds: clampSignedUrlTtl(),
    });

    return NextResponse.json({
      id: member.id,
      photo: signed.url,
      storageKey: key,
      expiresAt: signed.expiresAt,
    });
  } catch (err) {
    if (err instanceof StorageError) {
      return toStorageErrorResponse(err);
    }
    throw err;
  }
}

export async function deleteMemberPhotoService(params: {
  request: NextRequest;
  memberId: string;
  adapter?: PrivateStorageAdapter;
}): Promise<NextResponse> {
  const authCtx = await requireAuthorizedGymContext(params.request, {
    permission: "canEditMembers",
    trainerMemberId: params.memberId,
  });
  if (authCtx instanceof NextResponse) return authCtx;

  const member = await prisma.member.findFirst({
    where: { id: params.memberId, gymId: authCtx.gymId, deletedAt: null },
    select: { id: true, photo: true },
  });
  if (!member) {
    return ApiErrors.notFound("Member");
  }

  try {
    const existingKey = extractPrivateStorageKey(member.photo);
    let adapter: PrivateStorageAdapter | null = null;
    let accountId: string | null = null;
    let validatedKey: string | null = null;

    if (existingKey) {
      adapter = params.adapter ?? getPrivateStorageAdapter();
      accountId = await resolveGymAccountId(authCtx.gymId);
      const parsed = parseTenantStorageKey(existingKey);

      if (
        parsed.kind !== "member_photo" ||
        parsed.accountId !== accountId ||
        parsed.gymId !== authCtx.gymId ||
        parsed.entityId !== member.id
      ) {
        return ApiErrors.forbidden("Storage object ownership mismatch");
      }
      validatedKey = parsed.key;
    }

    const cleared = await prisma.member.updateMany({
      where: {
        id: member.id,
        gymId: authCtx.gymId,
        deletedAt: null,
        photo: member.photo,
      },
      data: { photo: null },
    });

    if (cleared.count === 0) {
      return ApiErrors.conflict(
        "Member photo was updated concurrently; please retry",
      );
    }

    if (adapter && accountId && validatedKey) {
      await cleanupReplacedTenantObject({
        adapter,
        key: validatedKey,
        expectedAccountId: accountId,
        expectedGymId: authCtx.gymId,
        expectedKind: "member_photo",
        expectedEntityId: member.id,
      });
    }

    return NextResponse.json({ success: true, id: member.id, photo: null });
  } catch (err) {
    if (err instanceof StorageError) {
      return toStorageErrorResponse(err);
    }
    throw err;
  }
}

export async function resolveMemberPhotoForDisplay(params: {
  storedPhoto: string | null;
  gymId: string;
  memberId: string;
  adapter?: PrivateStorageAdapter;
}): Promise<string | null> {
  if (!params.storedPhoto) return null;

  const key = extractPrivateStorageKey(params.storedPhoto);
  if (!key) {
    // Legacy data:image/... or DiceBear https://... avatar URLs preserved verbatim.
    return params.storedPhoto;
  }

  const parsed = parseTenantStorageKey(key);
  const accountId = await resolveGymAccountId(params.gymId);
  if (
    parsed.kind !== "member_photo" ||
    parsed.accountId !== accountId ||
    parsed.gymId !== params.gymId ||
    parsed.entityId !== params.memberId
  ) {
    throw new StorageError(
      "STORAGE_ACCESS_DENIED",
      "Cross-tenant storage reference denied",
      403,
    );
  }

  try {
    const adapter = params.adapter ?? getPrivateStorageAdapter();
    const signed = await adapter.createSignedReadUrl({
      key: parsed.key,
      expiresInSeconds: clampSignedUrlTtl(),
    });
    return signed.url;
  } catch (err) {
    logger.warn("Failed to sign private member photo URL for display", {
      memberId: params.memberId,
      gymId: params.gymId,
      reason: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export async function uploadGymLogoService(params: {
  request: NextRequest;
  adapter?: PrivateStorageAdapter;
}): Promise<NextResponse> {
  const authCtx = await requireAuthorizedGymContext(params.request, {
    adminOnly: true,
  });
  if (authCtx instanceof NextResponse) return authCtx;

  const sizeLimitError = checkMultipartContentLength(
    params.request,
    STORAGE_ASSET_POLICIES.gym_logo.maxBytes,
  );
  if (sizeLimitError) return sizeLimitError;

  const form = await params.request.formData().catch(() => null);
  if (!form) {
    return ApiErrors.badRequest("Invalid multipart form payload");
  }

  if (form.has("accountId") || form.has("gymId")) {
    return ApiErrors.validationError(
      "Tenant identifiers cannot be injected via upload form fields",
    );
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return ApiErrors.badRequest("file is required");
  }

  const metaError = checkFileMetadataSize(file, "gym_logo");
  if (metaError) return metaError;

  const gym = await prisma.gym.findFirst({
    where: { id: authCtx.gymId },
    select: { id: true, accountId: true, logoStorageKey: true },
  });
  if (!gym) {
    return ApiErrors.notFound("Gym");
  }

  try {
    const adapter = params.adapter ?? getPrivateStorageAdapter();
    const bytes = Buffer.from(await file.arrayBuffer());
    const validated = validateUploadFile({
      bytes,
      declaredMimeType: file.type,
      fileName: file.name,
      kind: "gym_logo",
    });

    const key = buildTenantObjectKey({
      kind: "gym_logo",
      accountId: gym.accountId,
      gymId: gym.id,
      extension: validated.extension,
    });

    await adapter.uploadPrivateObject({
      key,
      body: bytes,
      contentType: validated.contentType,
    });

    let updatedCount = 0;
    try {
      const updated = await prisma.gym.updateMany({
        where: {
          id: gym.id,
          accountId: gym.accountId,
          logoStorageKey: gym.logoStorageKey,
        },
        data: { logoStorageKey: key },
      });
      updatedCount = updated.count;
    } catch (dbErr) {
      await cleanupReplacedTenantObject({
        adapter,
        key,
        expectedAccountId: gym.accountId,
        expectedGymId: gym.id,
        expectedKind: "gym_logo",
      });
      throw dbErr;
    }

    if (updatedCount === 0) {
      await cleanupReplacedTenantObject({
        adapter,
        key,
        expectedAccountId: gym.accountId,
        expectedGymId: gym.id,
        expectedKind: "gym_logo",
      });
      return ApiErrors.conflict(
        "Gym logo was modified concurrently; please retry",
      );
    }

    if (gym.logoStorageKey && gym.logoStorageKey !== key) {
      await cleanupReplacedTenantObject({
        adapter,
        key: gym.logoStorageKey,
        expectedAccountId: gym.accountId,
        expectedGymId: gym.id,
        expectedKind: "gym_logo",
      });
    }

    const signed = await adapter.createSignedReadUrl({
      key,
      expiresInSeconds: clampSignedUrlTtl(),
    });

    return NextResponse.json({
      gymId: gym.id,
      logoStorageKey: key,
      signedUrl: signed.url,
      expiresAt: signed.expiresAt,
    });
  } catch (err) {
    if (err instanceof StorageError) {
      return toStorageErrorResponse(err);
    }
    throw err;
  }
}

export async function deleteGymLogoService(params: {
  request: NextRequest;
  adapter?: PrivateStorageAdapter;
}): Promise<NextResponse> {
  const authCtx = await requireAuthorizedGymContext(params.request, {
    adminOnly: true,
  });
  if (authCtx instanceof NextResponse) return authCtx;

  const gym = await prisma.gym.findFirst({
    where: { id: authCtx.gymId },
    select: { id: true, accountId: true, logoStorageKey: true },
  });
  if (!gym) {
    return ApiErrors.notFound("Gym");
  }

  try {
    let adapter: PrivateStorageAdapter | null = null;
    let validatedKey: string | null = null;

    if (gym.logoStorageKey) {
      adapter = params.adapter ?? getPrivateStorageAdapter();
      const parsed = parseTenantStorageKey(gym.logoStorageKey);
      if (
        parsed.kind !== "gym_logo" ||
        parsed.accountId !== gym.accountId ||
        parsed.gymId !== gym.id
      ) {
        return ApiErrors.forbidden("Storage object ownership mismatch");
      }
      validatedKey = parsed.key;
    }

    const cleared = await prisma.gym.updateMany({
      where: {
        id: gym.id,
        accountId: gym.accountId,
        logoStorageKey: gym.logoStorageKey,
      },
      data: { logoStorageKey: null },
    });

    if (cleared.count === 0) {
      return ApiErrors.conflict(
        "Gym logo was updated concurrently; please retry",
      );
    }

    if (adapter && validatedKey) {
      await cleanupReplacedTenantObject({
        adapter,
        key: validatedKey,
        expectedAccountId: gym.accountId,
        expectedGymId: gym.id,
        expectedKind: "gym_logo",
      });
    }

    return NextResponse.json({ success: true, gymId: gym.id, logoStorageKey: null });
  } catch (err) {
    if (err instanceof StorageError) {
      return toStorageErrorResponse(err);
    }
    throw err;
  }
}

export async function resolveGymLogoSignedUrlForProfile(params: {
  gymId: string;
  accountId: string;
  logoStorageKey: string | null;
  adapter?: PrivateStorageAdapter;
}): Promise<string | null> {
  if (!params.logoStorageKey) return null;

  try {
    const parsed = parseTenantStorageKey(params.logoStorageKey);
    if (
      parsed.kind !== "gym_logo" ||
      parsed.accountId !== params.accountId ||
      parsed.gymId !== params.gymId
    ) {
      return null;
    }
    const adapter = params.adapter ?? getPrivateStorageAdapter();
    const signed = await adapter.createSignedReadUrl({
      key: parsed.key,
      expiresInSeconds: clampSignedUrlTtl(),
    });
    return signed.url;
  } catch {
    return null;
  }
}

export async function createAuthorizedSignedReadUrlService(params: {
  key: string;
  expiresInSeconds?: number;
  adapter?: PrivateStorageAdapter;
}): Promise<{ ok: true; signed: SignedStorageUrl } | { ok: false; response: NextResponse }> {
  const session = await auth();
  if (!session?.user?.id) {
    return { ok: false, response: ApiErrors.unauthorized() };
  }
  if (session.user.mustChangePassword) {
    return {
      ok: false,
      response: ApiErrors.forbidden(
        "Password change required before accessing files",
      ),
    };
  }

  try {
    const parsed = parseTenantStorageKey(params.key);
    const ttl = clampSignedUrlTtl(params.expiresInSeconds);

    if (parsed.kind === "saas_upi_proof") {
      const actor = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { id: true, isActive: true, isSuperAdmin: true },
      });
      if (!actor || !actor.isActive) {
        return { ok: false, response: ApiErrors.forbidden("Account inactive") };
      }

      if (!actor.isSuperAdmin) {
        const membership = await prisma.accountMembership.findUnique({
          where: {
            userId_accountId: {
              userId: actor.id,
              accountId: parsed.accountId,
            },
          },
          select: { role: true, gymId: true, isActive: true },
        });
        const isAuthorizedProofViewer =
          Boolean(membership?.isActive) &&
          (membership?.role === "OWNER" ||
            (membership?.role === "ADMIN" && membership?.gymId === null));
        if (!isAuthorizedProofViewer) {
          return {
            ok: false,
            response: ApiErrors.forbidden("Access denied for payment proof"),
          };
        }
      }

      const payment = await prisma.saasUpiPayment.findFirst({
        where: {
          id: parsed.entityId,
          accountId: parsed.accountId,
          screenshotStorageKey: parsed.key,
        },
        select: { id: true },
      });
      if (!payment) {
        return { ok: false, response: ApiErrors.notFound("File") };
      }

      const adapter = params.adapter ?? getPrivateStorageAdapter();
      if (typeof adapter.privateObjectExists === "function") {
        const exists = await adapter.privateObjectExists(parsed.key);
        if (!exists) {
          return { ok: false, response: ApiErrors.notFound("File") };
        }
      }
      const signed = await adapter.createSignedReadUrl({
        key: parsed.key,
        expiresInSeconds: ttl,
      });
      return { ok: true, signed };
    }

    // Gym-scoped objects: verify explicit gym + account ownership & role.
    const canAccess = await userCanAccessGym(session.user.id, parsed.gymId);
    if (!canAccess) {
      return {
        ok: false,
        response: ApiErrors.forbidden("Access denied for requested gym"),
      };
    }

    const gym = await prisma.gym.findFirst({
      where: { id: parsed.gymId, accountId: parsed.accountId },
      select: { id: true, logoStorageKey: true },
    });
    if (!gym) {
      return {
        ok: false,
        response: ApiErrors.forbidden("Access denied for requested tenant"),
      };
    }

    const role = await getEffectiveRoleForGym(session.user.id, parsed.gymId);
    if (!role) {
      return {
        ok: false,
        response: ApiErrors.forbidden("Access denied for requested gym"),
      };
    }

    if (parsed.kind === "gym_logo") {
      if (gym.logoStorageKey !== parsed.key) {
        return { ok: false, response: ApiErrors.notFound("File") };
      }
    } else {
      try {
        requirePermission(session, "canViewMembers", role);
      } catch (err) {
        if (err instanceof PermissionError) {
          return {
            ok: false,
            response: ApiErrors.permissionDenied("canViewMembers"),
          };
        }
        throw err;
      }

      if (role === "TRAINER") {
        const assigned = await trainerHasAssignedMember(
          parsed.gymId,
          session.user.id,
          parsed.entityId,
        );
        if (!assigned) {
          return {
            ok: false,
            response: ApiErrors.forbidden("Trainers can only access assigned clients"),
          };
        }
      }

      if (parsed.kind === "member_photo") {
        const member = await prisma.member.findFirst({
          where: {
            id: parsed.entityId,
            gymId: parsed.gymId,
            deletedAt: null,
          },
          select: { photo: true },
        });
        if (!member || member.photo !== encodePrivateStorageRef(parsed.key)) {
          return { ok: false, response: ApiErrors.notFound("File") };
        }
      }
    }

    const adapter = params.adapter ?? getPrivateStorageAdapter();
    const signed = await adapter.createSignedReadUrl({
      key: parsed.key,
      expiresInSeconds: ttl,
    });
    return { ok: true, signed };
  } catch (err) {
    if (err instanceof StorageError) {
      return { ok: false, response: toStorageErrorResponse(err) };
    }
    throw err;
  }
}
