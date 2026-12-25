import {
  SkeletonCard,
  SkeletonFields,
  SkeletonPage,
  SkeletonTableCard,
} from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonCard>
        <SkeletonFields fields={1} />
      </SkeletonCard>
      <SkeletonTableCard rows={8} columns={4} />
    </SkeletonPage>
  );
}
