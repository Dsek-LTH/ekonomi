import "server-only";

import { CLOSING_AREAS, type AreaPart } from "@/lib/closing/tasks";
import { STARTER_GUIDES, STARTER_TODOS } from "@/lib/closing/starter";
import type { ClosingYear } from "@/lib/data/closing";
import { getAreaParts } from "@/lib/data/closing-areas";
import type { ClosingArea, ClosingStage } from "@/lib/domain/types";
import { prisma } from "@/lib/server/db";
import type { TxClient } from "@/lib/server/tx";

export interface ClosingTaskView {
  id: string;
  /** Null for a todo somebody wrote. */
  area: ClosingArea | null;
  /** Empty for an area, whose title is the app's. */
  title: string;
  guide: string;
  note: string;
  stage: ClosingStage;
  /** What was noted on the same task last year. */
  lastYearNote: string;
  /** What the app counts as left. Always empty for a todo. */
  parts: AreaPart[];
}

const ORDER = [{ sortOrder: "asc" }, { id: "asc" }] as const;

/** The year's tasks, the areas first. Null until the year is started. */
export async function getClosingTasks(year: ClosingYear): Promise<ClosingTaskView[] | null> {
  const rows = await prisma.closingTask.findMany({
    where: { financialYear: year.id },
    orderBy: [...ORDER],
    select: {
      id: true,
      area: true,
      title: true,
      guide: true,
      note: true,
      stage: true,
      copiedFrom: { select: { note: true } },
    },
  });
  if (rows.length === 0) return null;

  const parts = await getAreaParts(year);
  const views = rows.map(({ copiedFrom, ...r }) => ({
    ...r,
    lastYearNote: copiedFrom?.note ?? "",
    parts: r.area ? parts[r.area] : [],
  }));
  return [
    ...CLOSING_AREAS.flatMap((a) => views.filter((v) => v.area === a)),
    ...views.filter((v) => v.area === null),
  ];
}

/** One writer at a time per year's list: starting it twice, or two moves at once, would mix up the order. */
export const lockClosingTasks = (tx: TxClient, year: number) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('closing-tasks'), ${year}::int)`;

/** Start a year as a copy of the latest one before it, or from the starter list. False when it is already started. */
export async function startClosingTasks(year: ClosingYear): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await lockClosingTasks(tx, year.id);
    if ((await tx.closingTask.count({ where: { financialYear: year.id } })) > 0) return false;

    const earlier = await tx.fortnoxFinancialYear.findMany({
      where: { toDate: { lt: new Date(`${year.fromDate}T00:00:00.000Z`) } },
      orderBy: { toDate: "desc" },
      select: { id: true },
    });
    const used = new Set(
      (
        await tx.closingTask.findMany({
          where: { financialYear: { in: earlier.map((y) => y.id) } },
          distinct: ["financialYear"],
          select: { financialYear: true },
        })
      ).map((r) => r.financialYear),
    );
    const from = earlier.find((y) => used.has(y.id));
    const last = from
      ? await tx.closingTask.findMany({
          where: { financialYear: from.id },
          orderBy: [...ORDER],
          select: { id: true, area: true, title: true, guide: true },
        })
      : null;

    const areas = CLOSING_AREAS.map((area) => {
      const before = last?.find((t) => t.area === area);
      return { area, guide: before?.guide ?? STARTER_GUIDES[area], copiedFromId: before?.id };
    });
    const todos = last
      ? last
          .filter((t) => t.area === null)
          .map((t) => ({ title: t.title, guide: t.guide, copiedFromId: t.id }))
      : STARTER_TODOS;
    await tx.closingTask.createMany({
      data: [...areas, ...todos].map((t, i) => ({ ...t, financialYear: year.id, sortOrder: i })),
    });
    return true;
  });
}
