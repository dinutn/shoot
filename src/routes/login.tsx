import { createFileRoute, Navigate } from "@tanstack/react-router";
import { LoginScreen } from "@/components/take/account";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): { failed?: boolean } =>
    search.failed ? { failed: true } : {},
  component: Login,
});

function Login() {
  const { failed } = Route.useSearch();
  const { user, isPending } = useCurrentUserState();
  if (user) return <Navigate to="/" />;
  if (isPending) return null;
  return <LoginScreen failed={failed} />;
}
