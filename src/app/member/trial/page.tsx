import { notFound } from "next/navigation";
import { MemberTrial } from "@/components/member/member-trial";

export const dynamic = "force-dynamic";
export const metadata = { title: "GymOS Member Trial", robots: { index: false, follow: false } };

export default function MemberTrialPage() {
  if (process.env.VERCEL_ENV !== "preview" && process.env.NODE_ENV !== "development") notFound();
  return <MemberTrial />;
}
