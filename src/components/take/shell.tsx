import { Link, useRouterState } from "@tanstack/react-router";
import { Images, SquareUser, LayoutGrid, Clapperboard, GalleryHorizontal } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";
import { useEffect, useState } from "react";
import { useDesk } from "@/lib/take/store";
import { onResume } from "@/lib/take/resume";
import { APP_VERSION } from "@/lib/take/version";
import { cn } from "@/lib/utils";

const links = [
  { to: "/", label: "Desk", icon: LayoutGrid, exact: true },
  { to: "/people", label: "People", icon: SquareUser, exact: false },
  { to: "/posts", label: "Posts", icon: Images, exact: false },
  { to: "/video", label: "Video", icon: Clapperboard, exact: false },
  { to: "/gallery", label: "Gallery", icon: GalleryHorizontal, exact: false },
] as const;

function NavLink({
  to,
  label,
  exact,
  icon: Icon,
  compact,
}: {
  to: "/" | "/people" | "/posts" | "/video" | "/gallery";
  label: string;
  exact: boolean;
  icon: typeof LayoutGrid;
  compact?: boolean;
}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const active = exact ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
  return (
    <Link
      to={to}
      className={cn(
        "flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium",
        compact && "flex-1 flex-col gap-1 px-2 text-xs",
        active ? "bg-ink text-paper" : "text-muted hover:bg-paper-2 hover:text-ink",
      )}
      aria-current={active ? "page" : undefined}
    >
      <Icon className="size-4" strokeWidth={1.75} aria-hidden />
      {label}
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  useDesk();
  const [awake, setAwake] = useState(0);
  useEffect(() => onResume(() => setAwake((value) => value + 1)), []);
  return (
    <div className="min-h-screen" data-shell="" data-awake={awake}>
      <header className="sticky top-0 z-20 border-b border-line bg-paper">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <Link to="/" className="flex items-baseline gap-2 text-ink">
            <span className="font-display text-xl leading-none tracking-tight">Shoot</span>
            <span className="text-sm font-medium text-muted">{APP_VERSION}</span>
          </Link>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Studio">
            {links.map((link) => (
              <NavLink key={link.to} {...link} />
            ))}
          </nav>
        </div>
      </header>
      <div className="mx-auto max-w-5xl px-4 pb-28 pt-6 md:pb-16">{children}</div>
      <nav
        className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
        aria-label="Studio"
      >
        <div className="mx-auto flex max-w-5xl">
          {links.map((link) => (
            <NavLink key={link.to} {...link} compact />
          ))}
        </div>
      </nav>
    </div>
  );
}

export function PageTitle({
  kicker,
  title,
  lede,
}: {
  kicker?: string;
  title: string;
  lede?: string;
}) {
  return (
    <header className="mb-8 max-w-2xl">
      {kicker ? <p className="mb-2 text-sm text-muted">{kicker}</p> : null}
      <h1 className="font-display text-4xl leading-tight tracking-tight text-ink">{title}</h1>
      {lede ? <p className="mt-3 text-base leading-relaxed text-ink-soft">{lede}</p> : null}
    </header>
  );
}

export function Panel({
  children,
  className,
  ...rest
}: { children: ReactNode; className?: string } & HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn("rounded-xl border border-line bg-card p-4", className)} {...rest}>
      {children}
    </section>
  );
}

export function BackLink({ to, label }: { to: "/" | "/people" | "/posts"; label: string }) {
  return (
    <Link to={to} className="mb-4 inline-flex min-h-11 items-center text-sm text-muted hover:text-ink">
      {label}
    </Link>
  );
}
