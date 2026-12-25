import { SkeletonCard, SkeletonDetailList, SkeletonPage } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonCard>
        <SkeletonDetailList rows={8} />
      </SkeletonCard>
    </SkeletonPage>
  );
}
