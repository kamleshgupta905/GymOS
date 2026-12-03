import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  ArrowRight,
  Building2,
  ExternalLink,
  Globe,
  Mail,
  MapPin,
  Phone,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { auth } from "@/lib/auth";
import { ActivateGymWorkspaceButton } from "@/components/tenancy/ActivateGymWorkspaceButton";
import {
  buildCanonicalGymPath,
  resolveAuthorizedGymBySlug,
} from "@/lib/tenancy/tenant-router";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export default async function CanonicalGymWorkspacePage({ params }: PageProps) {
  const { slug } = await params;
  const session = await auth();

  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(buildCanonicalGymPath(slug))}`);
  }

  if (session.user.mustChangePassword) {
    redirect("/change-password");
  }

  const context = await resolveAuthorizedGymBySlug({
    userId: session.user.id,
    isSuperAdmin: session.user.isSuperAdmin === true,
    rawSlug: slug,
  });

  if (!context) {
    notFound();
  }

  const { gym, account, role, isSuperAdminView, canOpenSettings } = context;
  const displayLogo = gym.logoSignedUrl ?? gym.logoUrl;
  const accentColor =
    gym.brandColor && /^#[0-9a-fA-F]{6}$/.test(gym.brandColor)
      ? gym.brandColor
      : "#f97316";

  return (
    <main className="min-h-screen bg-background text-foreground py-12 px-4 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-6">
        <div
          className="rounded-2xl border border-border/80 bg-card p-6 sm:p-8 shadow-sm"
          style={{ borderTopWidth: "4px", borderTopColor: accentColor }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-6">
            <div className="flex items-center gap-4">
              {displayLogo ? (
                <Image
                  src={displayLogo} width={64} height={64} unoptimized
                  alt={gym.name}
                  className="h-16 w-16 rounded-xl object-cover border border-border bg-muted"
                />
              ) : (
                <div
                  className="flex h-16 w-16 items-center justify-center rounded-xl text-white shadow-sm"
                  style={{ backgroundColor: accentColor }}
                >
                  <Building2 className="h-8 w-8" />
                </div>
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-bold tracking-tight">{gym.name}</h1>
                  {role ? (
                    <Badge variant="secondary">{role}</Badge>
                  ) : isSuperAdminView ? (
                    <Badge variant="outline">SUPER ADMIN VIEW</Badge>
                  ) : null}
                  {account.isDemo ? (
                    <Badge variant="outline">DEMO</Badge>
                  ) : (
                    <Badge variant="outline">{account.status}</Badge>
                  )}
                </div>
                {gym.tagline ? (
                  <p className="mt-1 text-sm text-muted-foreground">{gym.tagline}</p>
                ) : (
                  <p className="mt-1 text-sm text-muted-foreground">
                    Organization: {account.name}
                  </p>
                )}
              </div>
            </div>

            {!isSuperAdminView ? (
              <div className="flex flex-wrap gap-3">
                <ActivateGymWorkspaceButton
                  gymId={gym.id}
                  targetPath="/dashboard"
                  label="Open Dashboard"
                  autoSyncContext
                >
                  <ArrowRight className="h-4 w-4 mr-2" />
                </ActivateGymWorkspaceButton>
                {canOpenSettings ? (
                  <ActivateGymWorkspaceButton
                    gymId={gym.id}
                    targetPath="/dashboard/settings"
                    label="Settings"
                    variant="outline"
                  >
                    <Settings className="h-4 w-4 mr-2" />
                  </ActivateGymWorkspaceButton>
                ) : null}
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
                <ShieldCheck className="h-4 w-4 text-primary" />
                Super Admin tenant oversight view
              </div>
            )}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              Workspace URLs
            </h2>
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Globe className="h-4 w-4" />
                  Workspace
                </span>
                <code className="font-mono text-xs">/g/{gym.slug}</code>
              </div>
              {gym.publicBookSlug ? (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
                  <span className="text-muted-foreground">Public Trial Page</span>
                  <Link
                    href={`/book/${encodeURIComponent(gym.publicBookSlug)}`}
                    className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline"
                  >
                    /book/{gym.publicBookSlug}
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              Location Details
            </h2>
            <div className="space-y-2 text-sm text-muted-foreground">
              <p className="flex items-center gap-2">
                <MapPin className="h-4 w-4 shrink-0" />
                <span>{gym.address || "Address not configured yet"}</span>
              </p>
              <p className="flex items-center gap-2">
                <Phone className="h-4 w-4 shrink-0" />
                <span>{gym.phone || "Phone not configured yet"}</span>
              </p>
              <p className="flex items-center gap-2">
                <Mail className="h-4 w-4 shrink-0" />
                <span>{gym.email || "Email not configured yet"}</span>
              </p>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
