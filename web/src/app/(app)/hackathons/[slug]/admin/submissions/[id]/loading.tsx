import { PageSkeleton } from "@/components/page-skeleton";

/** Its own, because the list this opens from shares every boundary above it. */
export default function Loading() {
  return <PageSkeleton rows={4} filters={false} className="mx-auto max-w-6xl" />;
}
