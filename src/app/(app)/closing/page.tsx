import { requirePage } from "@/lib/server/current-user";
import { canBookkeep, canViewBookkeeping } from "@/lib/domain/permissions";
import { getClosingTasks } from "@/lib/data/closing-tasks";
import TasksClient from "./tasks-client";
import { NoClosingYear, getOpenClosingYear } from "./year";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("closing");

// Bokslut for the header's räkenskapsår, opened on what there is to do. Readable by the treasury and the revisorer.
export default async function ClosingPage() {
  const user = await requirePage(canViewBookkeeping);
  const year = await getOpenClosingYear();
  if (!year) return <NoClosingYear />;

  return (
    <TasksClient
      // The year is switched in the header. Nothing half-written follows along to another one.
      key={year.id}
      year={year}
      tasks={await getClosingTasks(year)}
      canWork={canBookkeep(user.capabilities)}
    />
  );
}
