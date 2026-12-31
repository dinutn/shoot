import { Link, useRouterState } from "@tanstack/react-router";
import type { HTMLAttributes, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { AccountButton } from "@/components/take/account";
import { VisitorBanner, VisitorGuard } from "@/components/take/visitor";
import {
  BackIcon,
  DeskIcon,
  EditIcon,
  GalleryIcon,
  ModelsIcon,
  PostIcon,
  ShootIcon,
  ShotsIcon,
} from "@/components/take/icons";
import { currentShootId, readStep, useCurrentShoot, useKind, type Step } from "@/lib/take/current";
import { latestReadyClip } from "@/lib/take/library";
import { loadClips } from "@/lib/take/clips";
import { useClipWatch } from "@/lib/take/clip-watch";
import { onResume } from "@/lib/take/resume";
import { openSampleSpace, openSpace } from "@/lib/take/space";
import { useDesk, useStudio } from "@/lib/take/store";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "desk", label: "Desk", icon: DeskIcon },
  { id: "models", label: "Models", icon: ModelsIcon },
  { id: "shoot", label: "Shoot", icon: ShootIcon },
  { id: "shots", label: "Shots", icon: ShotsIcon },
  { id: "edit", label: "Edit", icon: EditIcon },
  { id: "post", label: "Post", icon: PostIcon },
  { id: "gallery", label: "Gallery", icon: GalleryIcon },
] as const;

type TabId = (typeof TABS)[number]["id"];

function useActiveTab(): TabId {
  return useRouterState({
    select: (state) => {
      const path = state.location.pathname;
      if (path.startsWith("/people")) return "models";
      if (path.startsWith("/gallery")) return "gallery";
      if (path.startsWith("/posts/"))
        return readStep((state.location.search as { step?: unknown }).step) ?? "shoot";
      if (path.startsWith("/video") || path.startsWith("/shoot")) return "shoot";
      if (path.startsWith("/shots")) return "shots";
      if (path.startsWith("/edit") || path.startsWith("/clips")) return "edit";
      if (path === "/post" || path === "/compose") return "post";
      return "desk";
    },
  });
}

function TabLink({
  id,
  className,
  current,
  children,
}: {
  id: TabId;
  className: string;
  current: boolean;
  children: ReactNode;
}) {
  const posts = useStudio((state) => state.posts);
  const remembered = useCurrentShoot((state) => state.id);
  const kind = useKind((state) => state.kind);
  const shared = { className, "aria-current": current ? ("page" as const) : undefined, children };
  if (id === "desk") return <Link to="/" {...shared} />;
  if (id === "models") return <Link to="/people" {...shared} />;
  if (id === "gallery") return <Link to="/gallery" {...shared} />;
  if (id === "shots") return <Link to="/shots" {...shared} />;
  if (kind === "clip" && id === "shoot") return <Link to="/video" {...shared} />;
  if (kind === "clip" && id === "edit" && loadClips().length)
    return <Link to="/clips" {...shared} />;
  const ready = kind === "clip" && id === "post" ? latestReadyClip() : "";
  if (ready) return <Link to="/compose" search={{ clip: ready }} {...shared} />;
  const step: Step = id;
  const postId = currentShootId(posts, remembered);
  if (postId) return <Link to="/posts/$postId" params={{ postId }} search={{ step }} {...shared} />;
  return <Link to={`/${step}`} {...shared} />;
}

export function Shell({ children }: { children: ReactNode }) {
  const active = useActiveTab();
  const path = useRouterState({ select: (state) => state.location.pathname });
  const { user, isPending } = useCurrentUserState();
  // Once someone is in, a lost session must not unmount a running shoot. Their
  // files stay open, the banner says so, and signing out reloads the page.
  const entered = useRef<"" | "account" | "visitor">("");
  const visiting = !user && !isPending && path !== "/login";
  if (user) {
    openSpace(user);
    entered.current = "account";
  } else if (visiting && !entered.current) {
    openSampleSpace();
    entered.current = "visitor";
  }
  useDesk(Boolean(entered.current));
  useClipWatch(Boolean(user));
  const inside = Boolean(entered.current) && path !== "/login";
  const [awake, setAwake] = useState(0);
  useEffect(() => onResume(() => setAwake((value) => value + 1)), []);
  useEffect(() => useKind.getState().recall(), []);
  return (
    <div className="min-h-screen" data-shell="" data-awake={awake}>
      {visiting ? <VisitorGuard /> : null}
      <header className="sticky top-0 z-20 border-b border-line bg-card">
        {visiting ? <VisitorBanner lapsed={entered.current === "account"} /> : null}
        <div className="mx-auto flex h-[66px] max-w-5xl items-center justify-between gap-4 px-5">
          <Link to="/" className="text-ink">
            <span className="block text-[17px] font-bold leading-5">STUDIO</span>
            <span className="block text-[11px] font-semibold leading-4 text-muted">
              AI PHOTOGRAPHY / CONTENT
            </span>
          </Link>
          <div className="flex items-center gap-3">
            {inside ? (
              <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
                {TABS.map((tab) => (
                  <TabLink
                    key={tab.id}
                    id={tab.id}
                    current={active === tab.id}
                    className={cn(
                      "flex min-h-11 items-center rounded-md px-3 text-sm font-semibold",
                      active === tab.id
                        ? "bg-ink text-card"
                        : "text-muted hover:bg-paper-2 hover:text-ink",
                    )}
                  >
                    {tab.label}
                  </TabLink>
                ))}
              </nav>
            ) : null}
            {user && inside ? <AccountButton user={user} /> : null}
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-xl px-[18px] pb-32 pt-6 md:max-w-5xl md:px-5 md:pb-16 md:pt-9">
        {inside || path === "/login" ? (
          children
        ) : (
          <p className="text-sm text-muted">Opening your desk…</p>
        )}
      </div>
      {inside ? (
        <nav
          className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
          aria-label="Main"
        >
          <div className="mx-auto grid h-[72px] max-w-xl grid-cols-7 px-0.5">
            {TABS.map((tab) => {
              const on = active === tab.id;
              const Icon = tab.icon;
              return (
                <TabLink
                  key={tab.id}
                  id={tab.id}
                  current={on}
                  className={cn(
                    "relative flex flex-col items-center gap-1 pt-2.5 text-[10px] leading-3",
                    on ? "font-bold text-ink" : "font-medium text-muted hover:text-ink",
                  )}
                >
                  {on ? (
                    <span className="absolute -top-0.5 h-[3px] w-7 rounded-full bg-ink" />
                  ) : null}
                  <Icon on={on} />
                  {tab.label}
                </TabLink>
              );
            })}
          </div>
        </nav>
      ) : null}
    </div>
  );
}

export function PageTitle({ title, lede }: { title: string; lede?: string }) {
  return (
    <header className="mb-5 px-1">
      <h1 className="text-[28px] font-bold leading-[34px] tracking-tight text-ink md:text-[34px] md:leading-10">
        {title}
      </h1>
      {lede ? <p className="mt-1 text-[13px] leading-[18px] text-muted">{lede}</p> : null}
    </header>
  );
}

/** The small capital heading above each block. */
export function Label({
  children,
  side,
  id,
}: {
  children: ReactNode;
  side?: ReactNode;
  id?: string;
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3 px-1">
      <h2 id={id} className="text-xs font-bold uppercase leading-4 text-muted">
        {children}
      </h2>
      {side ? <span className="text-xs font-semibold leading-4 text-muted">{side}</span> : null}
    </div>
  );
}

export function Panel({
  children,
  className,
  ...rest
}: { children: ReactNode; className?: string } & HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn("rounded-lg border border-line bg-card p-3.5", className)} {...rest}>
      {children}
    </section>
  );
}

const backClass =
  "mb-1 -ml-1 inline-flex min-h-11 items-center gap-1 pr-2 text-sm font-semibold text-ink";

export function BackLink({
  to,
  label,
}: {
  to: "/" | "/people" | "/posts" | "/video" | "/shots";
  label: string;
}) {
  return (
    <Link to={to} search={{}} className={backClass}>
      <BackIcon />
      {label}
    </Link>
  );
}

export function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" data-explore="" className={backClass} onClick={onClick}>
      <BackIcon />
      {label}
    </button>
  );
}
