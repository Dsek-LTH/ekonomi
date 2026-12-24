import { prisma } from "@/lib/server/db";
import { fail, gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { NewTaskBody } from "@/lib/api/schemas/closing";
import { lockClosingTasks } from "@/lib/data/closing-tasks";
import { canBookkeep } from "@/lib/domain/permissions";

export async function POST(req: Request, ctx: { params: Promise<{ year: string }> }) {
  const g = await gate(canBookkeep);
  if (!g.ok) return g.res;
  const parsed = await parseBody(req, NewTaskBody);
  if (!parsed.ok) return parsed.res;
  const financialYear = Number((await ctx.params).year);
  if (!Number.isInteger(financialYear)) return fail(404, "closing.yearNotFound");

  return prisma.$transaction(async (tx) => {
    await lockClosingTasks(tx, financialYear);
    // A todo is added to a started list. Without one there is no year to add it to, or nobody has begun.
    const last = await tx.closingTask.aggregate({
      where: { financialYear },
      _max: { sortOrder: true },
    });
    if (last._max.sortOrder === null) return fail(409, "closing.notStarted");
    await tx.closingTask.create({
      data: { financialYear, title: parsed.data.title, sortOrder: last._max.sortOrder + 1 },
    });
    return new Response(null, { status: 204 });
  });
}
