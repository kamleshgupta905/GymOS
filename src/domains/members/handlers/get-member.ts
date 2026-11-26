import { NextRequest, NextResponse } from "next/server";
import { getGymContext, GymContextError } from "@/domains/tenancy";
import type { IMemberQueries } from "../interfaces";
import type { MemberApiDetailDTO } from "../types";
import { ApiErrors } from "@/lib/api-handler";
import {
  resolveMemberPhotoForDisplay,
  toStorageErrorResponse,
} from "@/lib/storage/tenant-storage-service";
import { StorageError } from "@/lib/storage/types";

export async function getMemberHandler(
  req: NextRequest,
  params: { id: string },
  memberQueries: IMemberQueries,
): Promise<NextResponse<MemberApiDetailDTO | { error: string }>> {
  try {
    const { gymId } = await getGymContext(req);
    const member = await memberQueries.getMemberApiDetail(params.id, gymId);
    if (!member) {
      return ApiErrors.notFound("Member");
    }

    const photo = await resolveMemberPhotoForDisplay({
      storedPhoto: member.photo,
      gymId,
      memberId: member.id,
    });

    return NextResponse.json({
      ...member,
      photo,
    });
  } catch (e) {
    if (e instanceof GymContextError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    if (e instanceof StorageError) {
      return toStorageErrorResponse(e) as NextResponse<{ error: string }>;
    }
    throw e;
  }
}
