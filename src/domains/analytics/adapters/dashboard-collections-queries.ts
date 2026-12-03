import { prisma } from "@/lib/prisma";
import { todayIST } from "@/lib/date-only";

type Total = { total: number; count: number };

export async function getDashboardCollectionStats(gymId: string) {
  const today = todayIST();
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const dayOfMonth = today.getUTCDate();
  const date = (year: number, month: number, day: number) =>
    new Date(Date.UTC(year, month, day));
  const currentStart = date(y, m, 1);
  const currentEnd = date(y, m + 1, 0);
  const previousStart = date(y, m - 1, 1);
  const previousEnd = date(y, m, 0);
  const priorYearStart = date(y - 1, m, 1);
  const priorYearEnd = date(y - 1, m + 1, 0);
  const previousThroughToday = date(
    y,
    m - 1,
    Math.min(dayOfMonth, previousEnd.getUTCDate()),
  );

  const rows = await prisma.payment.groupBy({
    by: ["receivedAt"],
    where: {
      gymId,
      status: "COMPLETED",
      OR: [
        { receivedAt: { gte: previousStart, lte: currentEnd } },
        { receivedAt: { gte: priorYearStart, lte: priorYearEnd } },
      ],
    },
    _sum: { amount: true },
    _count: { id: true },
  });

  const totals = new Map(
    rows.map((row) => [
      row.receivedAt.toISOString().slice(0, 10),
      { total: Number(row._sum.amount ?? 0), count: row._count.id },
    ]),
  );
  const forDay = (day: Date): Total =>
    totals.get(day.toISOString().slice(0, 10)) ?? { total: 0, count: 0 };
  const range = (start: Date, end: Date): Total => {
    const sum = { total: 0, count: 0 };
    for (
      let day = new Date(start);
      day <= end;
      day.setUTCDate(day.getUTCDate() + 1)
    ) {
      const value = forDay(day);
      sum.total += value.total;
      sum.count += value.count;
    }
    return sum;
  };
  const compare = (current: number, last: number) => ({
    current,
    last,
    difference: current - last,
    percentageChange: last > 0 ? ((current - last) / last) * 100 : 0,
  });

  const currentToDate = range(currentStart, today);
  const previousToDate = range(previousStart, previousThroughToday);
  const priorYearMonth = range(priorYearStart, priorYearEnd);
  const todayTotal = forDay(today);
  const previousSameDay =
    dayOfMonth <= previousEnd.getUTCDate()
      ? forDay(date(y, m - 1, dayOfMonth))
      : { total: 0, count: 0 };
  const dayComparison = compare(todayTotal.total, previousSameDay.total);
  return {
    currentMonth: {
      ...range(currentStart, currentEnd),
      upToToday: currentToDate,
    },
    lastMonth: {
      ...range(previousStart, previousEnd),
      upToSameDay: previousToDate,
    },
    lastYearSameMonth: priorYearMonth,
    today: todayTotal,
    lastMonthSameDay: previousSameDay,
    comparisons: {
      monthOverMonth: compare(currentToDate.total, previousToDate.total),
      yearOverYear: compare(currentToDate.total, priorYearMonth.total),
      dayComparison: {
        today: dayComparison.current,
        lastMonthSameDay: dayComparison.last,
        difference: dayComparison.difference,
        percentageChange: dayComparison.percentageChange,
      },
    },
    dayByDay: Array.from({ length: dayOfMonth }, (_, index) => {
      const day = index + 1;
      const current = forDay(date(y, m, day));
      const previous =
        day <= previousEnd.getUTCDate()
          ? forDay(date(y, m - 1, day))
          : { total: 0, count: 0 };
      const { difference, percentageChange } = compare(
        current.total,
        previous.total,
      );
      return {
        day,
        currentMonth: { amount: current.total, count: current.count },
        lastMonth: { amount: previous.total, count: previous.count },
        difference,
        percentageChange,
      };
    }),
  };
}
