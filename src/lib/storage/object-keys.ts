import { randomUUID } from "node:crypto";
import { StorageError, type StorageAssetKind } from "./types";

export const STORAGE_URI_PREFIX = "storage:";

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_FILE_RE = /^[a-f0-9-]{8,64}\.(jpg|jpeg|png|webp|gif|pdf)$/;

function assertSafeSegment(value: string, label: string): string {
  const trimmed = value.trim();
  if (!SAFE_SEGMENT_RE.test(trimmed)) {
    throw new StorageError(
      "STORAGE_VALIDATION_ERROR",
      `Invalid ${label} for storage key`,
      400,
    );
  }
  return trimmed;
}

function assertSafeExtension(extension: string): string {
  const clean = extension.trim().toLowerCase().replace(/^\./, "");
  if (!/^(jpg|jpeg|png|webp|gif|pdf)$/.test(clean)) {
    throw new StorageError(
      "STORAGE_VALIDATION_ERROR",
      "Invalid file extension",
      400,
    );
  }
  return clean;
}

export function buildTenantObjectKey(params: {
  kind: StorageAssetKind;
  accountId: string;
  gymId?: string;
  entityId?: string;
  extension: string;
  objectId?: string;
}): string {
  const accountId = assertSafeSegment(params.accountId, "accountId");
  const ext = assertSafeExtension(params.extension);
  const objectId = assertSafeSegment(params.objectId ?? randomUUID(), "objectId").toLowerCase();

  switch (params.kind) {
    case "gym_logo": {
      const gymId = assertSafeSegment(params.gymId ?? "", "gymId");
      return `accounts/${accountId}/gyms/${gymId}/logos/${objectId}.${ext}`;
    }
    case "member_photo": {
      const gymId = assertSafeSegment(params.gymId ?? "", "gymId");
      const memberId = assertSafeSegment(params.entityId ?? "", "memberId");
      return `accounts/${accountId}/gyms/${gymId}/members/${memberId}/${objectId}.${ext}`;
    }
    case "tenant_document": {
      const gymId = assertSafeSegment(params.gymId ?? "", "gymId");
      const ownerId = assertSafeSegment(params.entityId ?? "", "entityId");
      return `accounts/${accountId}/gyms/${gymId}/documents/${ownerId}/${objectId}.${ext}`;
    }
    case "saas_upi_proof": {
      const paymentId = assertSafeSegment(params.entityId ?? "", "paymentId");
      return `accounts/${accountId}/saas-upi/${paymentId}/${objectId}.${ext}`;
    }
  }
}

export type ParsedStorageKey =
  | {
      kind: "gym_logo";
      key: string;
      accountId: string;
      gymId: string;
      fileName: string;
    }
  | {
      kind: "member_photo";
      key: string;
      accountId: string;
      gymId: string;
      entityId: string;
      fileName: string;
    }
  | {
      kind: "tenant_document";
      key: string;
      accountId: string;
      gymId: string;
      entityId: string;
      fileName: string;
    }
  | {
      kind: "saas_upi_proof";
      key: string;
      accountId: string;
      entityId: string;
      fileName: string;
    };

export function parseTenantStorageKey(rawKey: string): ParsedStorageKey {
  if (typeof rawKey !== "string") {
    throw new StorageError("STORAGE_VALIDATION_ERROR", "Invalid storage key", 400);
  }

  const key = rawKey.trim();
  if (
    !key ||
    key.length > 512 ||
    key.startsWith("/") ||
    key.includes("\\") ||
    key.includes("..") ||
    key.includes("%") ||
    key.includes("?") ||
    key.includes("#") ||
    key.includes("//") ||
    /[\u0000-\u001f\u007f]/.test(key)
  ) {
    throw new StorageError("STORAGE_VALIDATION_ERROR", "Malformed storage key", 400);
  }

  const parts = key.split("/");
  if (parts[0] !== "accounts" || !SAFE_SEGMENT_RE.test(parts[1] ?? "")) {
    throw new StorageError(
      "STORAGE_VALIDATION_ERROR",
      "Storage key must be tenant-namespaced under accounts/<accountId>",
      400,
    );
  }
  const accountId = parts[1];

  // accounts/<accountId>/gyms/<gymId>/logos/<file>
  if (
    parts.length === 6 &&
    parts[2] === "gyms" &&
    SAFE_SEGMENT_RE.test(parts[3]) &&
    parts[4] === "logos" &&
    SAFE_FILE_RE.test(parts[5])
  ) {
    return {
      kind: "gym_logo",
      key,
      accountId,
      gymId: parts[3],
      fileName: parts[5],
    };
  }

  // accounts/<accountId>/gyms/<gymId>/members/<memberId>/<file>
  if (
    parts.length === 7 &&
    parts[2] === "gyms" &&
    SAFE_SEGMENT_RE.test(parts[3]) &&
    parts[4] === "members" &&
    SAFE_SEGMENT_RE.test(parts[5]) &&
    SAFE_FILE_RE.test(parts[6])
  ) {
    return {
      kind: "member_photo",
      key,
      accountId,
      gymId: parts[3],
      entityId: parts[5],
      fileName: parts[6],
    };
  }

  // accounts/<accountId>/gyms/<gymId>/documents/<ownerId>/<file>
  if (
    parts.length === 7 &&
    parts[2] === "gyms" &&
    SAFE_SEGMENT_RE.test(parts[3]) &&
    parts[4] === "documents" &&
    SAFE_SEGMENT_RE.test(parts[5]) &&
    SAFE_FILE_RE.test(parts[6])
  ) {
    return {
      kind: "tenant_document",
      key,
      accountId,
      gymId: parts[3],
      entityId: parts[5],
      fileName: parts[6],
    };
  }

  // accounts/<accountId>/saas-upi/<paymentId>/<file>
  if (
    parts.length === 5 &&
    parts[2] === "saas-upi" &&
    SAFE_SEGMENT_RE.test(parts[3]) &&
    SAFE_FILE_RE.test(parts[4])
  ) {
    return {
      kind: "saas_upi_proof",
      key,
      accountId,
      entityId: parts[3],
      fileName: parts[4],
    };
  }

  throw new StorageError(
    "STORAGE_VALIDATION_ERROR",
    "Unrecognized storage key structure",
    400,
  );
}

export function extractPrivateStorageKey(storedValue: string | null | undefined): string | null {
  if (!storedValue || !storedValue.startsWith(STORAGE_URI_PREFIX)) {
    return null;
  }
  return storedValue.slice(STORAGE_URI_PREFIX.length);
}

export function encodePrivateStorageRef(key: string): string {
  parseTenantStorageKey(key);
  return `${STORAGE_URI_PREFIX}${key}`;
}
