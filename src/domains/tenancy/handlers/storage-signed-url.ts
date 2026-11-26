import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { createAuthorizedSignedReadUrlService } from "@/lib/storage/tenant-storage-service";
import type { PrivateStorageAdapter } from "@/lib/storage/types";

const signedUrlSchema = z
  .object({
    key: z.string().trim().min(1, "Storage key is required").max(512),
    expiresInSeconds: z.number().int().min(60).max(300).optional(),
  })
  .strict();

export async function createSignedStorageUrlHandler(
  request: NextRequest,
  adapter?: PrivateStorageAdapter,
) {
  const parsed = await parseJsonBody(request, signedUrlSchema);
  if (!parsed.ok) return parsed.response;

  const result = await createAuthorizedSignedReadUrlService({
    key: parsed.data.key,
    expiresInSeconds: parsed.data.expiresInSeconds,
    adapter,
  });

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({
    success: true,
    ...result.signed,
  });
}
