import {
  STORAGE_ASSET_POLICIES,
  StorageError,
  type StorageAssetKind,
} from "./types";

const WINDOWS_RESERVED_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

const MIME_TO_EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
};

export function normalizeDeclaredMime(mime: string | null | undefined): string {
  const clean = (mime ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (clean === "image/jpg" || clean === "image/pjpeg") return "image/jpeg";
  return clean;
}

/**
 * Normalizes an arbitrary user-supplied filename into a safe ASCII basename stem
 * suitable only for logs/metadata (object keys always use server-generated UUIDs).
 */
export function normalizeSafeFilename(rawName: string | null | undefined): string {
  if (!rawName || typeof rawName !== "string") {
    return "upload";
  }

  // Strip null bytes, bidi controls, and path segments.
  const withoutControls = rawName
    .replace(/\0/g, "")
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e]/g, "");
  const baseOnly = withoutControls.split(/[/\\]+/).pop() ?? "";
  const stem = baseOnly.replace(/\.[^.]*$/, "");
  const ascii = stem
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 64);

  if (!ascii || WINDOWS_RESERVED_NAMES.has(ascii) || ascii.includes("..")) {
    return "upload";
  }
  return ascii;
}

/**
 * Detect canonical MIME type purely from leading magic bytes.
 */
export function detectMagicMimeType(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  // PDF: %PDF-
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }

  return null;
}

export type ValidatedUploadFile = {
  contentType: string;
  extension: string;
  sizeBytes: number;
  safeFilename: string;
};

export function validateUploadFile(params: {
  bytes: Buffer;
  declaredMimeType?: string | null;
  fileName?: string | null;
  kind: StorageAssetKind;
}): ValidatedUploadFile {
  const policy = STORAGE_ASSET_POLICIES[params.kind];
  const sizeBytes = params.bytes.byteLength;

  if (sizeBytes <= 0) {
    throw new StorageError(
      "STORAGE_VALIDATION_ERROR",
      "Uploaded file is empty",
      400,
    );
  }

  if (sizeBytes > policy.maxBytes) {
    const limitKb = Math.round(policy.maxBytes / 1024);
    throw new StorageError(
      "STORAGE_VALIDATION_ERROR",
      `File exceeds maximum allowed size of ${limitKb}KB`,
      400,
    );
  }

  const declared = normalizeDeclaredMime(params.declaredMimeType);
  if (
    declared &&
    declared !== "application/octet-stream" &&
    !policy.allowedMimeTypes.has(declared)
  ) {
    throw new StorageError(
      "STORAGE_VALIDATION_ERROR",
      "Unsupported file type",
      400,
    );
  }

  const detected = detectMagicMimeType(params.bytes);
  if (!detected || !policy.allowedMimeTypes.has(detected)) {
    throw new StorageError(
      "STORAGE_VALIDATION_ERROR",
      "File signature does not match an allowed format",
      400,
    );
  }

  if (
    declared &&
    declared !== "application/octet-stream" &&
    declared !== detected
  ) {
    throw new StorageError(
      "STORAGE_VALIDATION_ERROR",
      "File content does not match declared MIME type",
      400,
    );
  }

  const extension = MIME_TO_EXTENSION[detected];
  if (!extension) {
    throw new StorageError(
      "STORAGE_VALIDATION_ERROR",
      "Unsupported file extension",
      400,
    );
  }

  return {
    contentType: detected,
    extension,
    sizeBytes,
    safeFilename: `${normalizeSafeFilename(params.fileName)}.${extension}`,
  };
}
