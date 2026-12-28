import { createFileRoute } from "@tanstack/react-router";
import { StepGate } from "@/components/take/step-gate";

export const Route = createFileRoute("/edit")({
  component: EditGate,
});

function EditGate() {
  return <StepGate step="edit" />;
}
