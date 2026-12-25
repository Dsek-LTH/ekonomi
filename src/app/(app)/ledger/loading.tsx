import { Card } from "@/components/ui/card";
import { PanelRow } from "@/components/report-panel";
import { Skeleton, SkeletonPage, SkeletonSheet } from "@/components/ui/skeleton";

// The page's shape: the parameters a column on the left from lg, folded behind one button below that.
export default function Loading() {
  return (
    <SkeletonPage>
      <div className="lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-6">
        <div className="mb-5 lg:mb-0">
          <div className="mb-3 flex items-center justify-between gap-3">
            <Skeleton className="h-10 w-24 rounded-full sm:h-8" />
            <Skeleton className="h-10 w-20 rounded-full sm:h-8" />
          </div>
          <Skeleton className="mb-3 h-10 w-full rounded-full lg:hidden" />
          <Card className="hidden lg:block">
            {[1, 3, 4, 1].map((fields, row) => (
              <PanelRow key={row}>
                {Array.from({ length: fields }, (_, i) => (
                  <div key={i}>
                    <Skeleton className="h-3 w-16" />
                    <Skeleton className="mt-1.5 h-8 w-full" />
                  </div>
                ))}
              </PanelRow>
            ))}
          </Card>
        </div>
        <SkeletonSheet rows={14} columns={5} />
      </div>
    </SkeletonPage>
  );
}
