"use server";
import { updateTag } from "next/cache";
import { cookies } from "next/headers";
import { auth } from "@/lib/auth";
import { resolveGymIdForUser } from "@/lib/gym-scope";
import { GYM_COOKIE_NAME } from "@/lib/gym-constants";
/** Refresh is a scoped read operation, including after a subscription expires. */
export async function revalidateDashboard() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  const store = await cookies();
  const gymId = await resolveGymIdForUser(
    session.user.id,
    store.get(GYM_COOKIE_NAME)?.value ?? null,
  );
  if (!gymId) throw new Error("Choose an authorized workspace");
  updateTag(`dashboard-gym-${gymId}`);
}
