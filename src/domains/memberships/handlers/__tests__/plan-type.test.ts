import { NextRequest } from "next/server";

jest.mock("@/lib/auth", () => ({
  auth: jest.fn().mockResolvedValue({ user: { id: "user-1", role: "ADMIN" } }),
}));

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

import { listPlansHandler } from "../list-plans";
import { updatePlanHandler } from "../update-plan";
import type { IPlanCommands, IPlanQueries } from "../../interfaces";

describe("Membership plans planType support", () => {
  it("listPlansHandler returns planType for GYM and PT plans", async () => {
    const planQueries: IPlanQueries = {
      listPlans: jest.fn().mockResolvedValue([
        {
          id: "plan-1",
          gymId: "gym-1",
          name: "Monthly Gym",
          durationDays: 30,
          price: 800,
          description: null,
          planType: "GYM",
          isActive: true,
        },
        {
          id: "plan-2",
          gymId: "gym-1",
          name: "Monthly PT",
          durationDays: 30,
          price: 2500,
          description: "Coach included",
          planType: "PT",
          isActive: true,
        },
      ]),
      getPlan: jest.fn(),
    };

    const req = new NextRequest("http://localhost:3000/api/plans?all=true");
    const res = await listPlansHandler(req, planQueries);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(2);
    expect(body[0].planType).toBe("GYM");
    expect(body[1].planType).toBe("PT");
  });

  it("updatePlanHandler forwards planType updates to commands", async () => {
    const updatePlanMock = jest.fn().mockResolvedValue({
      id: "plan-1",
      gymId: "gym-1",
      name: "Monthly PT",
      durationDays: 30,
      price: 2500,
      description: null,
      planType: "PT",
      isActive: true,
    });
    const planCommands: IPlanCommands = {
      updatePlan: updatePlanMock,
      deactivatePlan: jest.fn(),
    };

    const req = new NextRequest("http://localhost:3000/api/plans/plan-1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Monthly PT", durationDays: 30, price: 2500, planType: "PT" }),
    });

    const res = await updatePlanHandler(req, { id: "plan-1" }, planCommands);
    expect(res.status).toBe(200);
    expect(updatePlanMock).toHaveBeenCalledWith("gym-1", "plan-1", {
      name: "Monthly PT",
      durationDays: 30,
      price: 2500,
      planType: "PT",
    });
  });
});
