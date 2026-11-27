import { redirect } from "next/navigation";
import { getActiveSuperAdminActor } from "@/lib/saas/super-admin-auth";
import { SuperAdminConsole } from "@/components/platform/SuperAdminConsole";

export const dynamic = "force-dynamic";

export default async function SuperAdminPage() {
  const actor = await getActiveSuperAdminActor();
  if (!actor) {
    redirect("/dashboard");
  }

  return <SuperAdminConsole actorName={actor.name} />;
}
