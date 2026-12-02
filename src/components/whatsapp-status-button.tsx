"use client";
import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
export function WhatsAppStatusButton() {
  return (
    <Button asChild variant="outline" size="sm">
      <Link href="/dashboard/communications" className="gap-2 text-xs">
        <MessageCircle className="h-3 w-3" aria-hidden="true" />
        <span>WhatsApp</span>
      </Link>
    </Button>
  );
}
