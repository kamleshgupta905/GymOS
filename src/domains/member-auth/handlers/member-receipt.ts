import { NextRequest, NextResponse } from "next/server";
import { jsPDF } from "jspdf";
import { prisma } from "@/lib/prisma";
import { requireMember } from "../session";
export async function memberReceipt(request: NextRequest, id: string) {
  const member = await requireMember(request);
  if (member instanceof NextResponse) return member;
  const payment = await prisma.payment.findFirst({
    where: { id, ...member },
    select: {
      id: true,
      amount: true,
      method: true,
      status: true,
      receivedAt: true,
      reference: true,
      Member: { select: { name: true } },
      Gym: { select: { name: true } },
    },
  });
  if (!payment)
    return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  const pdf = new jsPDF();
  pdf.setFontSize(22);
  pdf.text("GymOS payment receipt", 20, 25);
  pdf.setFontSize(12);
  const lines = [
    payment.Gym.name,
    `Receipt: ${payment.id}`,
    `Member: ${payment.Member.name}`,
    `Date: ${payment.receivedAt.toISOString().slice(0, 10)}`,
    `Amount: INR ${payment.amount.toFixed(2)}`,
    `Method: ${payment.method}`,
    `Status: ${payment.status}`,
    ...(payment.reference ? [`Reference: ${payment.reference}`] : []),
  ];
  lines.forEach((line, i) =>
    pdf.text(pdf.splitTextToSize(line, 170), 20, 45 + i * 12),
  );
  return new NextResponse(pdf.output("arraybuffer"), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="gymos-receipt.pdf"',
      "Cache-Control": "no-store",
    },
  });
}
