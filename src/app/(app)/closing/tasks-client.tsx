"use client";

// The year's bokslut: the parts done in the app as cards, with what the app counts as left, and under them a plain
// list of everything else. Every stage is set by hand. The counts are help and decide nothing.
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useConfirm } from "@/components/confirm-dialog";
import { PageShell } from "@/components/page-shell";
import { useMutation } from "@/components/shell/use-mutation";
import { Button, PlainButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/field";
import { IconCheck, IconChevronRight, IconDots, IconPlus } from "@/components/ui/icons";
import { Menu, MenuItem } from "@/components/ui/menu";
import type { MoveTaskBody, NewTaskBody, TaskPatch } from "@/lib/api/schemas/closing";
import { CLOSING_STAGES, type AreaPart } from "@/lib/closing/tasks";
import type { ClosingYear } from "@/lib/data/closing";
import type { ClosingTaskView } from "@/lib/data/closing-tasks";
import type { ClosingStage } from "@/lib/domain/types";
import { useFormat } from "@/lib/ui/use-format";
import { cn } from "@/lib/ui/utils";
import { TaskDialog } from "./task-dialog";

export default function TasksClient({
  year,
  tasks,
  canWork,
}: {
  year: ClosingYear;
  tasks: ClosingTaskView[] | null;
  canWork: boolean;
}) {
  const t = useTranslations("closing");
  const tTasks = useTranslations("closing.tasks");
  const { dateTime } = useFormat();
  const { pending, mutate } = useMutation();

  return (
    <PageShell
      title={t("yearTitle", { year: year.year })}
      view={
        <span className="text-sm text-muted">
          {year.lastSyncAt ? t("lastSync", { when: dateTime(year.lastSyncAt) }) : t("neverSynced")}
        </span>
      }
    >
      {tasks === null ? (
        <EmptyState
          title={tTasks("notStarted")}
          description={tTasks("notStartedBody")}
          action={
            canWork ? (
              <Button
                loading={pending === "start"}
                onClick={() =>
                  mutate(`/api/closing/${year.id}/tasks/start`, {
                    key: "start",
                    error: tTasks("startFailed"),
                  })
                }
              >
                <IconChevronRight className="size-4" />
                {tTasks("start")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Tasks url={`/api/closing/${year.id}/tasks`} tasks={tasks} canWork={canWork} />
      )}
    </PageShell>
  );
}

function Tasks({
  url,
  tasks,
  canWork,
}: {
  url: string;
  tasks: ClosingTaskView[];
  canWork: boolean;
}) {
  const t = useTranslations("closing.tasks");
  const tArea = useTranslations("closing.area");
  const confirm = useConfirm();
  const { mutate } = useMutation();
  const [openId, setOpenId] = useState<string | null>(null);

  // A stage just set, until the server's answer arrives with the next `tasks`.
  const [set, setSet] = useState<ReadonlyMap<string, ClosingStage>>(new Map());
  const [seen, setSeen] = useState(tasks);
  if (seen !== tasks) {
    setSeen(tasks);
    setSet(new Map());
  }

  const shown = tasks.map((task) => ({
    ...task,
    title: task.area ? tArea(task.area) : task.title,
    stage: set.get(task.id) ?? task.stage,
  }));
  const areas = shown.filter((task) => task.area !== null);
  const todos = shown.filter((task) => task.area === null);
  const open = shown.find((task) => task.id === openId) ?? null;

  const setStage = async (id: string, stage: ClosingStage) => {
    setSet((m) => new Map(m).set(id, stage));
    const body: TaskPatch = { stage };
    const saved = await mutate(`${url}/${id}`, {
      method: "PATCH",
      key: id,
      body,
      error: t("saveFailed"),
    });
    if (saved) return;
    setSet((m) => {
      const back = new Map(m);
      back.delete(id);
      return back;
    });
  };

  const move = (id: string, direction: MoveTaskBody["direction"]) =>
    mutate(`${url}/${id}/move`, { key: id, body: { direction }, error: t("saveFailed") });

  const remove = async (task: ClosingTaskView) => {
    const ok = await confirm({
      title: t("remove"),
      message: t("removeConfirm", { title: task.title }),
      confirmLabel: t("remove"),
      tone: "danger",
    });
    if (!ok) return;
    await mutate(`${url}/${task.id}`, { method: "DELETE", key: task.id, error: t("saveFailed") });
  };

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="closing-areas">
        <SectionTitle id="closing-areas" title={t("inApp")} tasks={areas} />
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {areas.map((task) => (
            <li
              key={task.id}
              className="flex min-w-0 flex-col gap-2 rounded-panel border border-border bg-background p-4 text-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <TaskTitle task={task} onOpen={() => setOpenId(task.id)} />
                <StageMark task={task} canWork={canWork} onSet={(s) => void setStage(task.id, s)} />
              </div>
              <PartLinks parts={task.parts} canWork={canWork} />
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="closing-todos">
        <SectionTitle id="closing-todos" title={t("todos")} tasks={todos} />
        <Card>
          <ul className="divide-y divide-divider">
            {todos.map((task, i) => (
              <li key={task.id} className="flex items-center gap-3 px-inset py-2.5 text-sm">
                <StageMark task={task} canWork={canWork} onSet={(s) => void setStage(task.id, s)} />
                <div className="min-w-0 flex-1">
                  <TaskTitle task={task} onOpen={() => setOpenId(task.id)} />
                </div>
                {canWork && (
                  <Menu
                    label={t("more")}
                    accessibleName={t("moreFor", { title: task.title })}
                    icon={<IconDots className="size-4" />}
                    iconOnly
                    size="sm"
                    variant="ghost"
                    narrow
                  >
                    {i > 0 && (
                      <MenuItem onClick={() => void move(task.id, "up")}>{t("moveUp")}</MenuItem>
                    )}
                    {i < todos.length - 1 && (
                      <MenuItem onClick={() => void move(task.id, "down")}>
                        {t("moveDown")}
                      </MenuItem>
                    )}
                    <MenuItem onClick={() => void remove(task)}>{t("remove")}</MenuItem>
                  </Menu>
                )}
              </li>
            ))}
            {canWork && (
              <li className="px-inset py-2.5">
                <NewTodo url={url} />
              </li>
            )}
          </ul>
          {!canWork && todos.length === 0 && (
            <p className="px-inset py-3 text-sm text-muted">{t("noTodos")}</p>
          )}
        </Card>
      </section>

      {open && (
        <TaskDialog
          key={open.id}
          url={`${url}/${open.id}`}
          task={open}
          canWork={canWork}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

function SectionTitle({
  id,
  title,
  tasks,
}: {
  id: string;
  title: string;
  tasks: ClosingTaskView[];
}) {
  const t = useTranslations("closing.tasks");
  const done = tasks.filter((task) => task.stage === "DONE").length;
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      <span className="text-sm tabular-nums text-muted">
        {t("progress", { done, total: tasks.length })}
      </span>
    </div>
  );
}

function TaskTitle({ task, onOpen }: { task: ClosingTaskView; onOpen: () => void }) {
  return (
    <PlainButton
      onClick={onOpen}
      className={cn(
        "min-w-0 text-left font-medium break-words hover:underline",
        task.stage === "DONE" && "text-muted",
      )}
    >
      {task.title}
    </PlainButton>
  );
}

const Mark = ({ stage }: { stage: ClosingStage }) => (
  <span
    aria-hidden
    className={cn(
      "flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full border",
      stage === "DONE"
        ? "border-success bg-success text-on-brand"
        : stage === "DOING"
          ? "border-blue"
          : "border-faint",
    )}
  >
    {stage === "DONE" && <IconCheck className="size-3.5" />}
    {/* Half full. */}
    {stage === "DOING" && <span className="mr-auto h-full w-1/2 bg-blue" />}
  </span>
);

/** Where the task stands. Pressed, it offers the other stages. */
function StageMark({
  task,
  canWork,
  onSet,
}: {
  task: ClosingTaskView;
  canWork: boolean;
  onSet: (stage: ClosingStage) => void;
}) {
  const t = useTranslations("closing.tasks");
  const label = t("stageOf", { title: task.title, stage: t(`stage.${task.stage}`) });
  if (!canWork) {
    return (
      <span role="img" aria-label={label} title={t(`stage.${task.stage}`)}>
        <Mark stage={task.stage} />
      </span>
    );
  }
  return (
    <Menu
      label={label}
      trigger={<Mark stage={task.stage} />}
      triggerClassName="flex rounded-full hover:opacity-70"
      narrow
      align={task.area ? "end" : "start"}
    >
      {CLOSING_STAGES.filter((s) => s !== task.stage).map((s) => (
        <MenuItem key={s} onClick={() => onSet(s)}>
          <span className="flex items-center gap-2">
            <Mark stage={s} />
            {t(`stage.${s}`)}
          </span>
        </MenuItem>
      ))}
    </Menu>
  );
}

/** What the app counts as left, each kind a link to the list of just those. */
function PartLinks({ parts, canWork }: { parts: AreaPart[]; canWork: boolean }) {
  const t = useTranslations("closing");
  if (parts.length === 0) return <p className="text-muted">{t("tasks.nothingLeft")}</p>;
  // Settings and the Inkorg are not a revisor's pages.
  const opens = (href: string) => canWork || !/^\/(admin|inbox)/.test(href);
  return (
    <ul className="flex flex-col gap-1">
      {parts.map((p) => {
        const label = t(`part.${p.key}`, {
          count: p.count,
          stock: p.stock ? t(`stock.${p.stock}`) : "",
          pass: p.pass ? t(`review.pass.${p.pass}`) : "",
        });
        return (
          <li key={`${p.key}:${p.stock ?? p.pass ?? ""}`}>
            {opens(p.href) ? (
              <Link href={p.href} className="text-accent hover:underline">
                {label}
              </Link>
            ) : (
              <span className="text-muted">{label}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Always there at the end of the list: write, press Enter, write the next. */
function NewTodo({ url }: { url: string }) {
  const t = useTranslations("closing.tasks");
  const { pending, mutate } = useMutation();
  const [title, setTitle] = useState("");

  return (
    <form
      className="flex items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const body: NewTaskBody = { title: title.trim() };
        if (!body.title || pending) return;
        // Cleared at once so the next can be written, and put back if it was not saved.
        setTitle("");
        const saved = await mutate(url, { key: "add", body, error: t("saveFailed") });
        if (!saved) setTitle((now) => now || body.title);
      }}
    >
      <div className="min-w-0 flex-1">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t("newTodo")}
          aria-label={t("newTodo")}
          autoComplete="off"
        />
      </div>
      <Button
        type="submit"
        iconOnly={t("add")}
        variant="secondary"
        disabled={!title.trim()}
        loading={pending === "add"}
      >
        <IconPlus className="size-4" />
      </Button>
    </form>
  );
}
