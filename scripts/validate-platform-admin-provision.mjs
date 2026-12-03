import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {PrismaClient} from "@prisma/client";
import {provisionPlatformAdministrator} from "./provision-platform-administrator.mjs";
const url=process.env.DATABASE_URL;
if(process.env.GYMOS_DISPOSABLE_DB!=="1" || !url?.includes("gymos_test")) throw Error("Disposable gymos_test database required");
const db=new PrismaClient();
const suffix=randomUUID();
const email=`provision-${suffix}@example.invalid`;
let user;
try {
 user=await db.user.create({data:{name:"Disposable operator target",email,contactNumber:`test-${suffix}`,mustChangePassword:false}});
 process.env.GYMOS_PLATFORM_ADMIN_EMAIL=email;
 delete process.env.GYMOS_PROVISION_PLATFORM_ADMIN;
 await assert.rejects(()=>provisionPlatformAdministrator(url),/acknowledgement/);
 assert.equal((await db.user.findUnique({where:{id:user.id}})).isSuperAdmin,false);
 process.env.GYMOS_PROVISION_PLATFORM_ADMIN="1";
 process.env.GYMOS_PLATFORM_ADMIN_EMAIL=`missing-${suffix}@example.invalid`;
 await assert.rejects(()=>provisionPlatformAdministrator(url),/exactly one/);
 assert.equal((await db.user.findUnique({where:{id:user.id}})).isSuperAdmin,false);
 process.env.GYMOS_PLATFORM_ADMIN_EMAIL=email;
 await db.user.update({where:{id:user.id},data:{isActive:false}});
 await assert.rejects(()=>provisionPlatformAdministrator(url),/must be active/);
 await db.user.update({where:{id:user.id},data:{isActive:true}});
 await provisionPlatformAdministrator(url);
 await provisionPlatformAdministrator(url);
 assert.equal((await db.user.findUnique({where:{id:user.id}})).isSuperAdmin,true);
 assert.equal(await db.auditLog.count({where:{userId:user.id,action:"PLATFORM_ADMINISTRATOR_PROVISIONED"}}),1);
 console.log("PASS explicit administrator acknowledgement, exact login matching, inactive-login rejection, provisioning and idempotent audit");
} finally {
 delete process.env.GYMOS_PLATFORM_ADMIN_EMAIL; delete process.env.GYMOS_PROVISION_PLATFORM_ADMIN;
 if(user) await db.user.delete({where:{id:user.id}});
 await db.$disconnect();
}
