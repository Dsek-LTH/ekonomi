import { prisma } from "@/lib/server/db";
import { fail, gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { TaskPatch } from "@/lib/api/schemas/closing";
import { canBookkeep } from "@/lib/domain/permissions";

type Ctx = { params: Promise<{ year: string; task: string }> };

async function find(ctx: Ctx) {
  const { year, task: id } = await ctx.params;
  const task = await prisma.closingTask.findUnique({
    where: { id },
    select: { id: true, financialYear: true, area: true },
  });
  return task && String(task.financialYear) === year ? task : null;
}

export async function PATCH(req: Request, ctx: Ctx) {
  const g = await gate(canBookkeep);
  if (!g.ok) return g.res;
  const parsed = await parseBody(req, TaskPatch);
  if (!parsed.ok) return parsed.res;

  const task = await find(ctx);
  if (!task) return fail(404, "closing.taskNotFound");
  if (task.area && parsed.data.title !== undefined) return fail(422, "closing.taskIsApps");

  await prisma.closingTask.update({ where: { id: task.id }, data: parsed.data });
  return new Response(null, { status: 204 });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const g = await gate(canBookkeep);
  if (!g.ok) return g.res;

  const task = await find(ctx);
  if (!task) return fail(404, "closing.taskNotFound");
  if (task.area) return fail(422, "closing.taskIsApps");

  await prisma.closingTask.delete({ where: { id: task.id } });
  return new Response(null, { status: 204 });
}
