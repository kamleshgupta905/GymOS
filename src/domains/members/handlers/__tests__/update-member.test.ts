import { NextRequest } from "next/server";

jest.mock("@/domains/tenancy", () => ({
  getGymContext: jest.fn().mockResolvedValue({ gymId: "gym-1", userId: "user-1" }),
  GymContextError: class GymContextError extends Error {
    statusCode: number;
    constructor(msg: string, statusCode = 403) {
      super(msg);
      this.statusCode = statusCode;
    }
  },
}));

jest.mock("@/lib/permissions", () => ({
  requirePermission: jest.fn(),
  PermissionError: class PermissionError extends Error {},
}));

jest.mock("@/lib/auth", () => ({
  auth: jest.fn().mockResolvedValue({ user: { id: "user-1", role: "ADMIN" } }),
}));

jest.mock("@/lib/member-protection", () => ({
  logMemberModification: jest.fn().mockResolvedValue(undefined),
  MemberProtectionError: class MemberProtectionError extends Error {},
}));

import { updateMemberHandler } from "../update-member";
import type { IMemberService } from "../../interfaces";

function makeRequest(body: unknown) {
  return new NextRequest("http://localhost:3000/api/members/mem-1", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("updateMemberHandler", () => {
  const getMemberByIdMock = jest.fn();
  const updateMemberMock = jest.fn();
  const mockService = {
    getMemberById: getMemberByIdMock,
    updateMember: updateMemberMock,
  } as unknown as IMemberService;

  beforeEach(() => {
    jest.clearAllMocks();
    const existing = {
      id: "mem-1",
      gymId: "gym-1",
      name: "Test Member",
      phone: "+919876543210",
      email: null,
      gender: "MALE",
      dateOfBirth: new Date("1995-01-01"),
      address: "Old St",
      emergencyContact: "9999999999",
      status: "ACTIVE",
      joinDate: new Date("2026-01-01"),
    };
    getMemberByIdMock.mockResolvedValue(existing);
    updateMemberMock.mockResolvedValue({
      ...existing,
      gender: null,
      dateOfBirth: null,
      address: null,
      emergencyContact: null,
    });
  });

  it("accepts null gender, dateOfBirth, address, and emergencyContact from inline clear actions", async () => {
    const res = await updateMemberHandler(
      makeRequest({ gender: null }),
      { id: "mem-1" },
      mockService,
    );
    expect(res.status).toBe(200);
    expect(updateMemberMock).toHaveBeenCalledWith("mem-1", "gym-1", { gender: null });
  });

  it("accepts empty strings for optional fields without failing validation", async () => {
    const res = await updateMemberHandler(
      makeRequest({ gender: "", dateOfBirth: "", address: "", emergencyContact: "" }),
      { id: "mem-1" },
      mockService,
    );
    expect(res.status).toBe(200);
  });
});
