import { Skeleton, SkeletonPage, SkeletonSheet } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <SkeletonPage
      back
      titleWidth="w-96 max-w-full"
      aside={<Skeleton className="h-8 w-full rounded-full md:w-64" />}
    >
      <div className="flex flex-col gap-4 lg:flex-row">
        <Skeleton className="hidden h-[60vh] w-64 shrink-0 rounded-panel lg:block" />
        <div className="min-w-0 flex-1">
          <SkeletonSheet rows={14} />
        </div>
      </div>
    </SkeletonPage>
  );
}
