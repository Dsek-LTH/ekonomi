import { prisma } from "@/lib/server/db";
import { fail, gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { MoveTaskBody } from "@/lib/api/schemas/closing";
import { lockClosingTasks } from "@/lib/data/closing-tasks";
import { canBookkeep } from "@/lib/domain/permissions";

export async function POST(req: Request, ctx: { params: Promise<{ year: string; task: string }> }) {
  const g = await gate(canBookkeep);
  if (!g.ok) return g.res;
  const parsed = await parseBody(req, MoveTaskBody);
  if (!parsed.ok) return parsed.res;
  const { year, task: id } = await ctx.params;
  const financialYear = Number(year);
  if (!Number.isInteger(financialYear)) return fail(404, "closing.yearNotFound");

  return prisma.$transaction(async (tx) => {
    await lockClosingTasks(tx, financialYear);
    // Only todos have an order of their own. The areas are always drawn first.
    const todos = await tx.closingTask.findMany({
      where: { financialYear, area: null },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      select: { id: true, sortOrder: true },
    });
    const at = todos.findIndex((t) => t.id === id);
    if (at === -1) return fail(404, "closing.taskNotFound");
    const here = todos[at];
    const there = todos[parsed.data.direction === "up" ? at - 1 : at + 1];
    if (there) {
      await tx.closingTask.update({ where: { id: here.id }, data: { sortOrder: there.sortOrder } });
      await tx.closingTask.update({ where: { id: there.id }, data: { sortOrder: here.sortOrder } });
    }
    return new Response(null, { status: 204 });
  });
}
