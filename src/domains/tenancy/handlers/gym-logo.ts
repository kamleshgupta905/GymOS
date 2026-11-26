import type { NextRequest } from "next/server";
import {
  deleteGymLogoService,
  uploadGymLogoService,
} from "@/lib/storage/tenant-storage-service";
import type { PrivateStorageAdapter } from "@/lib/storage/types";

export async function uploadGymLogoHandler(
  request: NextRequest,
  adapter?: PrivateStorageAdapter,
) {
  return uploadGymLogoService({ request, adapter });
}

export async function deleteGymLogoHandler(
  request: NextRequest,
  adapter?: PrivateStorageAdapter,
) {
  return deleteGymLogoService({ request, adapter });
}
