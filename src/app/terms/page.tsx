import type { Metadata } from "next";
import { LegalPageLayout } from "@/components/legal/legal-page-layout";
import { termsSections } from "@/lib/legal/content";

export const metadata: Metadata = {
  title: "Terms of Service | GymOS",
  description: "Terms governing use of the GymOS multi-tenant gym management platform.",
};

export default function TermsPage() {
  return (
    <LegalPageLayout
      title="Terms of Service"
      description="Rules and conditions for using GymOS as a gym owner or staff user."
      sections={termsSections}
    />
  );
}
