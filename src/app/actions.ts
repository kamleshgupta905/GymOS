"use server";

import { revalidateTag } from "next/cache";
import { auth } from "@/lib/auth";
import { resolveAccountIdForUser } from "@/lib/account-scope";
import { assertServerActionEntitlement } from "@/lib/saas/entitlements";

export async function revalidateDashboard() {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }
  const accountId = await resolveAccountIdForUser(session.user.id, null);
  if (accountId) {
    await assertServerActionEntitlement({
      accountId,
      category: "GYM_OPERATIONAL_WRITE",
      isSuperAdmin: session.user.isSuperAdmin === true,
    });
  }
  revalidateTag("dashboard", "max");
}
