export type StorageAssetKind =
  | "member_photo"
  | "gym_logo"
  | "tenant_document"
  | "saas_upi_proof";

export type StorageAssetPolicy = {
  maxBytes: number;
  allowedMimeTypes: ReadonlySet<string>;
};

export const STORAGE_ASSET_POLICIES: Record<StorageAssetKind, StorageAssetPolicy> = {
  member_photo: {
    maxBytes: 512_000,
    allowedMimeTypes: new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
    ]),
  },
  gym_logo: {
    maxBytes: 2 * 1024 * 1024,
    allowedMimeTypes: new Set(["image/jpeg", "image/png", "image/webp"]),
  },
  tenant_document: {
    maxBytes: 5 * 1024 * 1024,
    allowedMimeTypes: new Set([
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
    ]),
  },
  saas_upi_proof: {
    maxBytes: 5 * 1024 * 1024,
    allowedMimeTypes: new Set(["image/jpeg", "image/png", "image/webp"]),
  },
};

export type StorageErrorCode =
  | "STORAGE_NOT_CONFIGURED"
  | "STORAGE_TIMEOUT"
  | "STORAGE_UPSTREAM_ERROR"
  | "STORAGE_VALIDATION_ERROR"
  | "STORAGE_ACCESS_DENIED"
  | "STORAGE_NOT_FOUND";

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly statusCode: number;

  constructor(code: StorageErrorCode, message: string, statusCode: number) {
    super(message);
    this.name = "StorageError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export type UploadPrivateObjectInput = {
  key: string;
  body: Buffer;
  contentType: string;
  cacheControl?: string;
};

export type UploadedPrivateObject = {
  bucket: string;
  key: string;
  contentType: string;
  sizeBytes: number;
};

export type CreateSignedUrlInput = {
  key: string;
  expiresInSeconds?: number;
};

export type SignedStorageUrl = {
  key: string;
  url: string;
  expiresInSeconds: number;
  expiresAt: string;
};

export type DeletePrivateObjectInput = {
  key: string;
};

export interface PrivateStorageAdapter {
  readonly providerName: string;
  uploadPrivateObject(input: UploadPrivateObjectInput): Promise<UploadedPrivateObject>;
  createSignedReadUrl(input: CreateSignedUrlInput): Promise<SignedStorageUrl>;
  deletePrivateObject(input: DeletePrivateObjectInput): Promise<void>;
  privateObjectExists?(key: string): Promise<boolean>;
}
