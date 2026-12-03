import { GymMenuProvider } from "@/components/dashboard/gym-menu-provider";
import { GYM_MENU_KEY, parseGymMenu } from "@/lib/gym-menu";
import { getGymSetting } from "@/domains/platform/settings/service";
import { cookies } from "next/headers";
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { ErrorBoundary } from "@/components/error-boundary";
import { GYM_COOKIE_NAME } from "@/lib/gym-constants";
import { listGymsForUser, resolveGymIdForUser } from "@/lib/gym-scope";
import { ensureWorkspaceSampleDataIfEmpty } from "@/lib/demo/workspace-sample-data";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session) {
    redirect("/login");
  }

  const cookieStore = await cookies();
  const initialGyms = await listGymsForUser(session.user.id);
  const initialGymId = await resolveGymIdForUser(
    session.user.id,
    cookieStore.get(GYM_COOKIE_NAME)?.value ?? null
  );

  if (initialGymId) {
    await ensureWorkspaceSampleDataIfEmpty(initialGymId, session.user.id).catch(() => false);
  }

  const menuPreferences = parseGymMenu(
    initialGymId ? await getGymSetting(initialGymId, GYM_MENU_KEY) : null,
  );

  return (
    <ErrorBoundary>
      <GymMenuProvider
        key={initialGymId ?? "none"}
        gymId={initialGymId}
        initialPreferences={menuPreferences}
      >
        <DashboardShell initialGyms={initialGyms} initialGymId={initialGymId}>
          {children}
        </DashboardShell>
      </GymMenuProvider>
    </ErrorBoundary>
  );
}
