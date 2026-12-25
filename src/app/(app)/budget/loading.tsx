import { Card } from "@/components/ui/card";
import { Skeleton, SkeletonPage } from "@/components/ui/skeleton";

/** The toolbar, the budget in force across the page, and the other versions as cards under it. */
export default function Loading() {
  return (
    <SkeletonPage width="content">
      <div className="flex items-center gap-2">
        <Skeleton className="h-8 min-w-0 flex-1 rounded-full sm:w-72 sm:flex-none" />
        <Skeleton className="ml-auto size-8 rounded-full sm:w-28" />
        <Skeleton className="size-8 rounded-full sm:w-28" />
      </div>
      <Card className="flex flex-wrap justify-between gap-4 px-inset py-4">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-10 w-72 max-w-full" />
      </Card>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="space-y-4 px-inset py-4">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-10 w-24" />
          </Card>
        ))}
      </div>
    </SkeletonPage>
  );
}
