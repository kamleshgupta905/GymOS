import { NextRequest } from "next/server";
import { z } from "zod";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import {
  deleteMemberPhotoService,
  uploadMemberPhotoService,
} from "@/lib/storage/tenant-storage-service";
import type { PrivateStorageAdapter } from "@/lib/storage/types";

const deletePhotoSchema = z
  .object({
    memberId: z.string().trim().min(1, "memberId is required"),
  })
  .strict();

export async function uploadMemberPhotoHandler(
  request: NextRequest,
  adapter?: PrivateStorageAdapter,
) {
  return uploadMemberPhotoService({ request, adapter });
}

export async function deleteMemberPhotoHandler(
  request: NextRequest,
  adapter?: PrivateStorageAdapter,
) {
  const parsed = await parseJsonBody(request, deletePhotoSchema);
  if (!parsed.ok) return parsed.response;

  return deleteMemberPhotoService({
    request,
    memberId: parsed.data.memberId,
    adapter,
  });
}
