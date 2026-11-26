import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ApiErrors } from "@/lib/api-handler";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { buildMemberAvatarUrl } from "@/lib/member-avatar";
import { extractPrivateStorageKey } from "@/lib/storage/object-keys";
import { getPrivateStorageAdapter } from "@/lib/storage/private-storage";
import { cleanupReplacedTenantObject } from "@/lib/storage/tenant-storage-service";
import type { PrivateStorageAdapter } from "@/lib/storage/types";

const bodySchema = z.object({
  memberId: z.string().min(1),
});

export async function generateMemberPhotoHandler(
  request: NextRequest,
  adapter?: PrivateStorageAdapter,
) {
  const parsed = await parseJsonBody(request, bodySchema);
  if (!parsed.ok) return parsed.response;

  const authCtx = await requireAuthorizedGymContext(request, {
    permission: "canEditMembers",
    trainerMemberId: parsed.data.memberId,
  });
  if (authCtx instanceof NextResponse) return authCtx;

  const member = await prisma.member.findFirst({
    where: { id: parsed.data.memberId, gymId: authCtx.gymId, deletedAt: null },
  });
  if (!member) return ApiErrors.notFound("Member not found");

  const previousPhoto = member.photo;
  const photo = buildMemberAvatarUrl(member.name, member.id);

  const updated = await prisma.member.updateMany({
    where: {
      id: member.id,
      gymId: authCtx.gymId,
      deletedAt: null,
      photo: previousPhoto,
    },
    data: { photo },
  });
  if (updated.count === 0) {
    return ApiErrors.conflict("Member photo was modified concurrently; please retry");
  }

  const previousKey = extractPrivateStorageKey(previousPhoto);
  if (previousKey) {
    const gym = await prisma.gym.findFirst({
      where: { id: authCtx.gymId },
      select: { accountId: true },
    });
    if (gym) {
      try {
        const resolvedAdapter = adapter ?? getPrivateStorageAdapter();
        await cleanupReplacedTenantObject({
          adapter: resolvedAdapter,
          key: previousKey,
          expectedAccountId: gym.accountId,
          expectedGymId: authCtx.gymId,
          expectedKind: "member_photo",
          expectedEntityId: member.id,
        });
      } catch {
        // Non-fatal if private storage is unconfigured when switching back to DiceBear avatar.
      }
    }
  }

  return NextResponse.json({ id: member.id, photo, name: member.name });
}
