/** Explicit, one-time operator action through the reviewed production release. */
import { PrismaClient } from "@prisma/client";
export async function provisionPlatformAdministrator(url) {
  const email = process.env.GYMOS_PLATFORM_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return;
  if (process.env.GYMOS_PROVISION_PLATFORM_ADMIN !== "1" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Explicit platform administrator provisioning acknowledgement is required.");
  const db = new PrismaClient({datasources:{db:{url}}});
  try {
    await db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'platform-admin:'+email},0))`;
      const matches = await tx.user.findMany({where:{email:{equals:email,mode:"insensitive"}},select:{id:true,isActive:true,mustChangePassword:true,isSuperAdmin:true},take:2});
      if (matches.length !== 1) throw new Error("Platform administrator target must match exactly one existing login; no user was created or changed.");
      const actor=matches[0];
      if (!actor.isActive || actor.mustChangePassword) throw new Error("Platform administrator target must be active with its required password change completed.");
      if (actor.isSuperAdmin) return;
      const updated=await tx.user.updateMany({where:{id:actor.id,isActive:true,mustChangePassword:false,isSuperAdmin:false},data:{isSuperAdmin:true}});
      if (updated.count!==1) throw new Error("Platform administrator login changed during provisioning; refusing update.");
      await tx.auditLog.create({data:{userId:actor.id,action:"PLATFORM_ADMINISTRATOR_PROVISIONED",entityType:"User",entityId:actor.id,details:{source:"explicit-production-operator-action"}}});
    });
    console.log("Explicitly selected existing platform administrator login is ready.");
  } finally {await db.$disconnect();}
}
