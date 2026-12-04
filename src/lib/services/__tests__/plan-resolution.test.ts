import {
  ensureGymStarterPlans,
  resolveOrCreateGymPlan,
} from "@/lib/services/plan-resolution";

function makeInMemoryPlanDb() {
  const plans: Array<{
    id: string;
    gymId: string;
    serviceId: string | null;
    name: string;
    durationDays: number;
    price: number;
    description: string | null;
    planType: "GYM";
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

  return {
    plans,
    db: {
      plan: {
        count: jest.fn(async ({ where }: { where: { gymId: string } }) =>
          plans.filter((p) => p.gymId === where.gymId).length,
        ),
        findFirst: jest.fn(async ({ where }: { where: { id: string; gymId: string } }) =>
          plans.find((p) => p.id === where.id && p.gymId === where.gymId) ?? null,
        ),
        findMany: jest.fn(
          async ({ where }: { where: { gymId: string; isActive?: boolean } }) =>
            plans.filter(
              (p) =>
                p.gymId === where.gymId &&
                (where.isActive === undefined || p.isActive === where.isActive),
            ),
        ),
        create: jest.fn(
          async ({
            data,
          }: {
            data: {
              id: string;
              gymId: string;
              name: string;
              durationDays: number;
              price: number;
              description?: string | null;
              isActive?: boolean;
            };
          }) => {
            if (plans.some((p) => p.id === data.id)) {
              throw new Error(`Duplicate global Plan.id collision: ${data.id}`);
            }
            const row = {
              id: data.id,
              gymId: data.gymId,
              serviceId: null,
              name: data.name,
              durationDays: data.durationDays,
              price: data.price,
              description: data.description ?? null,
              planType: "GYM" as const,
              isActive: data.isActive ?? true,
              createdAt: new Date(),
              updatedAt: new Date(),
            };
            plans.push(row);
            return row;
          },
        ),
      },
    } as unknown as Parameters<typeof resolveOrCreateGymPlan>[0],
  };
}

describe("Multi-tenant Gym Plan resolution", () => {
  it("never collides on literal 'monthly' across multiple new gyms with zero plans", async () => {
    const { db, plans } = makeInMemoryPlanDb();

    const planA = await resolveOrCreateGymPlan(db, {
      gymId: "gym-a",
      planId: "monthly",
      amount: 27,
      duration: null,
    });
    const planB = await resolveOrCreateGymPlan(db, {
      gymId: "gym-b",
      planId: "monthly",
      amount: 1200,
      duration: null,
    });

    expect(planA.id).not.toBe("monthly");
    expect(planB.id).not.toBe("monthly");
    expect(planA.id).not.toBe(planB.id);
    expect(planA.gymId).toBe("gym-a");
    expect(planB.gymId).toBe("gym-b");
    expect(plans).toHaveLength(2);
  });

  it("seeds starter plans for newly provisioned gyms only once", async () => {
    const { db, plans } = makeInMemoryPlanDb();

    const first = await ensureGymStarterPlans(db, "gym-new");
    expect(first).toHaveLength(3);
    expect(plans.map((p) => p.name)).toEqual(["Monthly", "Quarterly", "Yearly"]);
    expect(new Set(plans.map((p) => p.id)).size).toBe(3);

    const second = await ensureGymStarterPlans(db, "gym-new");
    expect(second).toHaveLength(3);
    expect(plans).toHaveLength(3);
  });
});
