import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ApiErrors } from "@/lib/api-handler";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import {
  resolveGymIdForUser,
  readRequestedGymIdFromRequest,
} from "@/lib/gym-scope";
import { enforceGymWriteEntitlement } from "@/lib/saas/entitlements";
import { sameOrigin } from "@/domains/member-auth/session";
import { GYM_MENU_KEY, MENU_FEATURES, parseGymMenu } from "@/lib/gym-menu";
import { gymKeyWhere } from "../service";

const preferencesSchema = z
  .object(
    Object.fromEntries(MENU_FEATURES.map((item) => [item.id, z.boolean()])),
  )
  .strict();
const schema = z.object({ preferences: preferencesSchema }).strict();
export async function gymMenuPreferencesHandler(request: NextRequest) {
  const limited = withRateLimit(
    request,
    // A setup session can change all 20 display toggles within one minute.
    request.method === "GET" ? "lenient" : "moderate",
  );
  if (limited) return limited;
  try {
    const session = await auth();
    if (!session?.user?.id) return ApiErrors.unauthorized();
    const requestedGymId = readRequestedGymIdFromRequest(request);
    const gymId = await resolveGymIdForUser(session.user.id, requestedGymId);
    if (!gymId || (requestedGymId && requestedGymId !== gymId))
      return ApiErrors.forbidden("No accessible gym selected");
    if (request.method === "PUT") {
      if (!sameOrigin(request))
        return ApiErrors.forbidden("Request origin denied");
      if (session.user.role !== "ADMIN")
        return ApiErrors.forbidden("Only gym owners can change menu options");
      // A global ADMIN session must also belong to this gym as its owner/admin.
      const gym = await prisma.gym.findUnique({
        where: { id: gymId },
        select: { accountId: true },
      });
      const membership = gym?.accountId
        ? await prisma.accountMembership.findFirst({
            where: { accountId: gym.accountId, userId: session.user.id },
            select: { role: true, isActive: true },
          })
        : null;
      const actor = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { role: true, accountId: true },
      });
      const allowed =
        actor?.role === "ADMIN" &&
        (membership
          ? membership.isActive && ["OWNER", "ADMIN"].includes(membership.role)
          : Boolean(gym?.accountId && actor.accountId === gym.accountId));
      if (!allowed) return ApiErrors.forbidden("Gym owner access required");
      const blocked = await enforceGymWriteEntitlement({
        gymId,
        method: request.method,
        isSuperAdmin: session.user.isSuperAdmin === true,
      });
      if (blocked) return blocked;
      const parsed = await parseJsonBody(request, schema);
      if (!parsed.ok) return parsed.response;
      await prisma.setting.upsert({
        where: gymKeyWhere(gymId, GYM_MENU_KEY),
        create: {
          gymId,
          key: GYM_MENU_KEY,
          value: JSON.stringify(parsed.data.preferences),
        },
        update: { value: JSON.stringify(parsed.data.preferences) },
      });
    }
    const stored = await prisma.setting.findUnique({
      where: gymKeyWhere(gymId, GYM_MENU_KEY),
      select: { value: true },
    });
    return NextResponse.json(
      { gymId, preferences: parseGymMenu(stored?.value) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return ApiErrors.internal("Could not save or load menu options");
  }
}
