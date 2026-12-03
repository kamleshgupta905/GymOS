import { redirect } from "next/navigation";
import { getActiveSuperAdminActor } from "@/lib/saas/super-admin-auth";
import { SuperAdminConsole } from "@/components/platform/SuperAdminConsole";

export const dynamic = "force-dynamic";

export default async function SuperAdminPage({searchParams}: {searchParams?:Promise<{tab?:string}>}) {
  const actor = await getActiveSuperAdminActor();
  if (!actor) {
    redirect("/dashboard");
  }

  const params=await searchParams;
  return <SuperAdminConsole actorName={actor.name} initialTab={params?.tab==="payments"?"payments":"overview"} />;
}
