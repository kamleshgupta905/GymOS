/**
 * Private Supabase Storage adapter (server-only).
 *
 * Security invariants:
 * - Reads SUPABASE_SERVICE_ROLE_KEY strictly on server; never uses NEXT_PUBLIC_* keys for auth.
 * - Targets private bucket ONLY (SUPABASE_STORAGE_BUCKET, default "gymos-private").
 * - Never creates public buckets or returns permanent public URLs.
 * - Mints short-lived signed URLs clamped strictly within [60s, 300s].
 * - Fails closed with StorageError("STORAGE_NOT_CONFIGURED", 503) when env config is missing.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readEnvVar } from "@/lib/prisma-env";
import { createLogger } from "@/lib/logger";
import { parseTenantStorageKey } from "./object-keys";
import {
  StorageError,
  type CreateSignedUrlInput,
  type DeletePrivateObjectInput,
  type PrivateStorageAdapter,
  type SignedStorageUrl,
  type UploadPrivateObjectInput,
  type UploadedPrivateObject,
} from "./types";

const logger = createLogger("private-storage");

export const DEFAULT_PRIVATE_STORAGE_BUCKET = "gymos-private";
export const DEFAULT_STORAGE_TIMEOUT_MS = 8_000;
export const MIN_SIGNED_URL_TTL_S = 60;
export const MAX_SIGNED_URL_TTL_S = 300;
export const DEFAULT_SIGNED_URL_TTL_S = 120;

const BUCKET_NAME_RE = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/;
const PLACEHOLDER_KEY_RE = /^(your-|replace-with|changeme|example)/i;

export type PrivateStorageConfig = {
  supabaseUrl: string;
  serviceRoleKey: string;
  bucket: string;
};

export function clampSignedUrlTtl(requested?: number): number {
  if (typeof requested !== "number" || !Number.isFinite(requested)) {
    return DEFAULT_SIGNED_URL_TTL_S;
  }
  const rounded = Math.trunc(requested);
  if (rounded < MIN_SIGNED_URL_TTL_S) return MIN_SIGNED_URL_TTL_S;
  if (rounded > MAX_SIGNED_URL_TTL_S) return MAX_SIGNED_URL_TTL_S;
  return rounded;
}

export function getPrivateStorageConfig(): PrivateStorageConfig {
  const supabaseUrl = readEnvVar("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = readEnvVar("SUPABASE_SERVICE_ROLE_KEY");
  const bucket =
    readEnvVar("SUPABASE_STORAGE_BUCKET") ?? DEFAULT_PRIVATE_STORAGE_BUCKET;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new StorageError(
      "STORAGE_NOT_CONFIGURED",
      "Private storage is not configured",
      503,
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(supabaseUrl);
  } catch {
    throw new StorageError(
      "STORAGE_NOT_CONFIGURED",
      "Invalid Supabase storage endpoint configuration",
      503,
    );
  }

  if (
    process.env.NODE_ENV === "production" &&
    parsedUrl.protocol !== "https:"
  ) {
    throw new StorageError(
      "STORAGE_NOT_CONFIGURED",
      "Private storage endpoint must use https:// in production",
      503,
    );
  }

  if (
    PLACEHOLDER_KEY_RE.test(serviceRoleKey) ||
    serviceRoleKey.length < 20
  ) {
    throw new StorageError(
      "STORAGE_NOT_CONFIGURED",
      "Invalid private storage credentials",
      503,
    );
  }

  if (!BUCKET_NAME_RE.test(bucket)) {
    throw new StorageError(
      "STORAGE_NOT_CONFIGURED",
      "Invalid private storage bucket name",
      503,
    );
  }

  return { supabaseUrl, serviceRoleKey, bucket };
}

function createTimeoutFetch(
  baseFetch: typeof fetch,
  timeoutMs: number,
): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    if (init?.signal) {
      if (init.signal.aborted) {
        controller.abort();
      } else {
        init.signal.addEventListener("abort", () => controller.abort(), {
          once: true,
        });
      }
    }

    try {
      return await baseFetch(input, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };
}

function mapProviderFailure(error: unknown, operation: string): StorageError {
  if (error instanceof StorageError) return error;

  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" &&
          error !== null &&
          "message" in error &&
          typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : String(error);

  const isTimeout =
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError")) ||
    /abort|timeout/i.test(message);

  if (isTimeout) {
    logger.warn("Private storage provider request timed out", { operation });
    return new StorageError(
      "STORAGE_TIMEOUT",
      "Storage provider timed out",
      504,
    );
  }

  logger.error(
    "Private storage provider error",
    error instanceof Error ? error : undefined,
    { operation },
  );
  return new StorageError(
    "STORAGE_UPSTREAM_ERROR",
    "Private storage operation failed",
    502,
  );
}

export class SupabasePrivateStorageAdapter implements PrivateStorageAdapter {
  readonly providerName = "supabase-private";
  private readonly bucket: string;
  private readonly client: SupabaseClient;

  constructor(options?: {
    config?: PrivateStorageConfig;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    client?: SupabaseClient;
  }) {
    const config = options?.config ?? getPrivateStorageConfig();
    this.bucket = config.bucket;
    const timeoutMs =
      options?.timeoutMs && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_STORAGE_TIMEOUT_MS;
    const timedFetch = createTimeoutFetch(
      options?.fetchImpl ?? fetch,
      timeoutMs,
    );

    this.client =
      options?.client ??
      createClient(config.supabaseUrl, config.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: timedFetch },
      });
  }

  async uploadPrivateObject(
    input: UploadPrivateObjectInput,
  ): Promise<UploadedPrivateObject> {
    const parsed = parseTenantStorageKey(input.key);

    try {
      const { error } = await this.client.storage
        .from(this.bucket)
        .upload(parsed.key, input.body, {
          contentType: input.contentType,
          cacheControl: input.cacheControl ?? "private, max-age=0, no-store",
          upsert: false,
        });

      if (error) {
        throw mapProviderFailure(error, "upload");
      }

      return {
        bucket: this.bucket,
        key: parsed.key,
        contentType: input.contentType,
        sizeBytes: input.body.byteLength,
      };
    } catch (err) {
      throw mapProviderFailure(err, "upload");
    }
  }

  async createSignedReadUrl(
    input: CreateSignedUrlInput,
  ): Promise<SignedStorageUrl> {
    const parsed = parseTenantStorageKey(input.key);
    const expiresInSeconds = clampSignedUrlTtl(input.expiresInSeconds);

    try {
      const { data, error } = await this.client.storage
        .from(this.bucket)
        .createSignedUrl(parsed.key, expiresInSeconds);

      if (error || !data?.signedUrl) {
        throw mapProviderFailure(
          error ?? new Error("Signed URL missing from storage response"),
          "createSignedUrl",
        );
      }

      return {
        key: parsed.key,
        url: data.signedUrl,
        expiresInSeconds,
        expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
      };
    } catch (err) {
      throw mapProviderFailure(err, "createSignedUrl");
    }
  }

  async deletePrivateObject(input: DeletePrivateObjectInput): Promise<void> {
    const parsed = parseTenantStorageKey(input.key);

    try {
      const { error } = await this.client.storage
        .from(this.bucket)
        .remove([parsed.key]);

      if (error) {
        throw mapProviderFailure(error, "delete");
      }
    } catch (err) {
      throw mapProviderFailure(err, "delete");
    }
  }

  async privateObjectExists(key: string): Promise<boolean> {
    const parsed = parseTenantStorageKey(key);
    const lastSlash = parsed.key.lastIndexOf("/");
    const folder = lastSlash >= 0 ? parsed.key.slice(0, lastSlash) : "";
    const fileName = lastSlash >= 0 ? parsed.key.slice(lastSlash + 1) : parsed.key;

    try {
      const { data, error } = await this.client.storage
        .from(this.bucket)
        .list(folder, { search: fileName, limit: 10 });

      if (error) {
        throw mapProviderFailure(error, "list");
      }
      return Array.isArray(data) && data.some((item) => item.name === fileName);
    } catch (err) {
      throw mapProviderFailure(err, "list");
    }
  }
}

export function getPrivateStorageAdapter(): PrivateStorageAdapter {
  return new SupabasePrivateStorageAdapter();
}
