/**
 * Operational gym selection helper for background cron jobs.
 * Ensures gym operational background mutations skip EXPIRED and SUSPENDED workspaces,
 * using PostgreSQL NOW() as authoritative clock.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";

export type OperationalCronGym = {
  id: string;
  name: string;
};

export async function getOperationalGymsForCron(
  prismaClient: PrismaClient = defaultPrisma,
): Promise<OperationalCronGym[]> {
  let dbNow = new Date();
  if (typeof prismaClient.$queryRaw === "function") {
    try {
      const rows = await prismaClient.$queryRaw<Array<{ dbNow: Date }>>(
        Prisma.sql`SELECT NOW() AS "dbNow"`,
      );
      if (rows?.[0]?.dbNow) dbNow = new Date(rows[0].dbNow);
    } catch {
      // Fallback only when $queryRaw is absent in unit tests
    }
  }

  return prismaClient.gym.findMany({
    where: {
      Account: {
        OR: [
          { status: "ACTIVE" },
          {
            status: "TRIAL",
            OR: [{ trialExpiresAt: null }, { trialExpiresAt: { gt: dbNow } }],
          },
        ],
      },
    },
    select: { id: true, name: true },
  });
}
