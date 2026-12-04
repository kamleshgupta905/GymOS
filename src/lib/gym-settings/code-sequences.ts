import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { gymKeyWhere } from "@/domains/platform/settings/service";
import {
  billCodePrefixKey,
  billCodeSequenceKey,
  DEFAULT_BILL_PREFIX,
  DEFAULT_MEMBER_PREFIX,
  memberCodePrefixKey,
  memberCodeSequenceKey,
} from "./keys";

type DbClient = Prisma.TransactionClient | typeof prisma;

async function getSetting(gymId: string, key: string, db: DbClient = prisma): Promise<string | null> {
  const row = await db.setting.findUnique({
    where: gymKeyWhere(gymId, key),
  });
  return row?.value ?? null;
}

async function nextSequence(
  gymId: string,
  key: string,
  initial = 0,
  db: DbClient = prisma,
): Promise<number> {
  const existing = await getSetting(gymId, key, db);
  const current = existing ? parseInt(existing, 10) : initial;
  const next = Number.isFinite(current) ? current + 1 : initial + 1;
  await db.setting.upsert({
    where: gymKeyWhere(gymId, key),
    create: { gymId, key, value: String(next) },
    update: { value: String(next) },
  });
  return next;
}

export async function getMemberCodePrefix(gymId: string, db: DbClient = prisma): Promise<string> {
  return (await getSetting(gymId, memberCodePrefixKey(gymId), db)) || DEFAULT_MEMBER_PREFIX;
}

export async function getBillCodePrefix(gymId: string, db: DbClient = prisma): Promise<string> {
  return (await getSetting(gymId, billCodePrefixKey(gymId), db)) || DEFAULT_BILL_PREFIX;
}

/** Next human member code using gym-configurable prefix + sequence. */
export async function generateNextMemberCode(
  gymId: string,
  db: DbClient = prisma,
): Promise<string> {
  const prefix = await getMemberCodePrefix(gymId, db);
  const seq = await nextSequence(gymId, memberCodeSequenceKey(gymId), 609, db);
  return `${prefix}${seq}`;
}

/** Next bill number: PREFIX-YYYYMM-#### */
export async function generateNextBillNumber(
  gymId: string,
  db: DbClient = prisma,
): Promise<string> {
  const prefix = await getBillCodePrefix(gymId, db);
  const year = new Date().getFullYear();
  const month = String(new Date().getMonth() + 1).padStart(2, "0");
  const seq = await nextSequence(gymId, billCodeSequenceKey(gymId), 0, db);
  const sequence = String(seq).padStart(4, "0");
  return `${prefix}${year}${month}-${sequence}`;
}
