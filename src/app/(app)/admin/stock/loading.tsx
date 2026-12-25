import { SkeletonCard, SkeletonFields, SkeletonPage } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonCard>
        <SkeletonFields fields={3} />
      </SkeletonCard>
      <SkeletonCard>
        <SkeletonFields fields={3} />
      </SkeletonCard>
    </SkeletonPage>
  );
}
