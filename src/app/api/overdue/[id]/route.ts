import { NextRequest } from "next/server";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import {
  deleteOverdueByIdHandler,
  patchOverdueByIdHandler,
} from "@/domains/collections/handlers/overdue-by-id";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  const { id } = await params;
  return patchOverdueByIdHandler(request, id);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  const { id } = await params;
  return deleteOverdueByIdHandler(request, id);
}
