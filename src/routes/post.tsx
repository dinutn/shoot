import { createFileRoute } from "@tanstack/react-router";
import { StepGate } from "@/components/take/step-gate";

export const Route = createFileRoute("/post")({
  component: PostGate,
});

function PostGate() {
  return <StepGate step="post" />;
}
