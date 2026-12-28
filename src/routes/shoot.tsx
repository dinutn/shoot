import { createFileRoute } from "@tanstack/react-router";
import { StepGate } from "@/components/take/step-gate";

export const Route = createFileRoute("/shoot")({
  component: ShootGate,
});

function ShootGate() {
  return <StepGate step="shoot" />;
}
