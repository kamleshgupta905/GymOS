import type { NextRequest } from "next/server";
import type { AccountMemberRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  ACCOUNT_COOKIE_NAME,
  ACCOUNT_HEADER_NAME,
} from "@/lib/account-constants";
import { DEFAULT_DEMO_ACCOUNT_ID } from "@/lib/gym-constants";
import { isPublicDemoEnabled } from "@/lib/security/feature-gates";

export type AccountOption = {
  id: string;
  name: string;
  role: AccountMemberRole;
};

export function readRequestedAccountIdFromRequest(request: NextRequest): string | null {
  const header = request.headers.get(ACCOUNT_HEADER_NAME);
  if (header?.trim()) return header.trim();
  const cookie = request.cookies.get(ACCOUNT_COOKIE_NAME)?.value;
  if (cookie?.trim()) return cookie.trim();
  return null;
}

/**
 * Accounts the user may access (franchise / agency multi-org).
 */
export async function listAccountsForUser(userId: string): Promise<AccountOption[]> {
  const allMemberships = await prisma.accountMembership.findMany({
    where: { userId },
    include: { Account: { select: { id: true, name: true } } },
    orderBy: { Account: { name: "asc" } },
  });

  const activeMemberships = allMemberships.filter((m) => m.isActive);
  if (activeMemberships.length > 0) {
    return activeMemberships.map((m) => ({
      id: m.Account.id,
      name: m.Account.name,
      role: m.role,
    }));
  }

  // If explicit memberships exist and all are disabled, do not fall back to legacy user.accountId
  if (allMemberships.length > 0) {
    return [];
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { accountId: true },
  });
  if (user?.accountId) {
    const account = await prisma.account.findUnique({
      where: { id: user.accountId },
      select: { id: true, name: true },
    });
    if (account) {
      return [{ id: account.id, name: account.name, role: "ADMIN" }];
    }
  }

  if (isPublicDemoEnabled()) {
    const demo = await prisma.account.findUnique({
      where: { id: DEFAULT_DEMO_ACCOUNT_ID },
      select: { id: true, name: true },
    });
    if (demo) return [{ id: demo.id, name: demo.name, role: "OWNER" }];
  }

  return [];
}

export async function resolveAccountIdForUser(
  userId: string,
  preferredAccountId: string | null | undefined,
): Promise<string | null> {
  const accounts = await listAccountsForUser(userId);
  if (accounts.length === 0) return null;
  if (preferredAccountId && accounts.some((a) => a.id === preferredAccountId)) {
    return preferredAccountId;
  }
  return accounts[0].id;
}

export async function getAccountMemberRole(
  userId: string,
  accountId: string,
  gymId?: string | null,
): Promise<AccountMemberRole | null> {
  const membership = await prisma.accountMembership.findUnique({
    where: { userId_accountId: { userId, accountId } },
    select: { role: true, gymId: true, isActive: true, BranchAssignments: { select: { gymId: true } } },
  });
  if (membership) {
    if (!membership.isActive) return null;
    if (membership.gymId !== null && gymId && membership.gymId !== gymId && !(membership.BranchAssignments || []).some(b => b.gymId === gymId)) {
      return null;
    }
    return membership.role;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { accountId: true, role: true },
  });
  if (user?.accountId === accountId) {
    return user.role === "ADMIN" ? "ADMIN" : "STAFF";
  }
  return null;
}

export async function getEffectiveRoleForGym(
  userId: string,
  gymId: string,
): Promise<AccountMemberRole | null> {
  const gym = await prisma.gym.findUnique({
    where: { id: gymId },
    select: { accountId: true },
  });
  if (!gym) return null;
  return getAccountMemberRole(userId, gym.accountId, gymId);
}

export async function userCanAccessAccount(
  userId: string,
  accountId: string,
): Promise<boolean> {
  const role = await getAccountMemberRole(userId, accountId);
  return role !== null;
}
