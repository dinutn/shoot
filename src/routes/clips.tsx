import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { ClipReview } from "@/components/take/clip-review";
import { useKind } from "@/lib/take/current";

/** Edit, for clips. Photos are edited in their own shoot. */
export const Route = createFileRoute("/clips")({
  validateSearch: (search: Record<string, unknown>): { clip?: string } =>
    typeof search.clip === "string" ? { clip: search.clip } : {},
  component: ClipsPage,
});

function ClipsPage() {
  const { clip } = Route.useSearch();
  useEffect(() => useKind.getState().use("clip"), []);
  return <ClipReview chosen={clip} />;
}
