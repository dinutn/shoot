import { useEffect, useState } from "react";
import { Sheet } from "@/components/take/parts";
import { Button } from "@/components/ui/button";
import { authEnabled, GROK_PROVIDERS, signIn, signOut } from "@/lib/auth/client";
import { hasGateSessionMarker } from "@/lib/auth/gate-session-marker";
import { useCurrentUserState, type AppUser } from "@/lib/auth/use-current-user";
import { errorWords, leftToday, refreshUsage, useUsage } from "@/lib/take/usage";
import { APP_VERSION } from "@/lib/take/version";

/** The Google and X buttons, with the waiting and failed states. */
export function SignInChoices({ failed = false }: { failed?: boolean }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(failed ? "Sign-in didn’t finish. Try again." : "");
  async function start(providerId: string) {
    setBusy(providerId);
    setError("");
    try {
      const here = window.location.pathname + window.location.search;
      await signIn(providerId, {
        callbackURL: here.startsWith("/login") ? "/" : here,
        errorCallbackURL: "/login?failed=true",
      });
    } catch (err) {
      setError(errorWords(err, "Sign-in didn’t finish. Try again."));
      setBusy("");
    }
  }
  return (
    <div className="grid gap-2">
      {GROK_PROVIDERS.map((provider) => (
        <Button
          key={provider.providerId}
          full
          variant={provider.idp === "google" ? "primary" : "secondary"}
          disabled={Boolean(busy)}
          onClick={() => void start(provider.providerId)}
        >
          {busy === provider.providerId ? "Opening sign-in" : `Continue with ${provider.label}`}
        </Button>
      ))}
      {error ? (
        <p role="alert" className="text-sm font-semibold leading-5 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function LoginScreen({ failed }: { failed?: boolean }) {
  return (
    <div className="mx-auto max-w-sm pt-10 md:pt-20">
      <h1 className="text-[28px] font-bold leading-[34px] tracking-tight">Sign in to STUDIO.</h1>
      <p className="mb-6 mt-1 text-sm leading-5 text-muted">
        Everyone gets a set number of photos and clips each day.
      </p>
      <SignInChoices failed={failed} />
      <p className="mt-4 text-[13px] leading-[18px] text-muted">
        Each account has its own models, shoots and photos. They’re kept on this device, so signing
        in on another one won’t bring them across.
      </p>
    </div>
  );
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const share = limit ? Math.min(100, (used / limit) * 100) : 100;
  return (
    <div>
      <div className="mb-1.5 flex justify-between gap-3 text-sm font-semibold">
        <span>{label}</span>
        <span className="text-muted">
          {used} of {limit}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-ink" style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

function AccountSheet({ user, onClose }: { user: AppUser | null; onClose: () => void }) {
  const usage = useUsage((state) => state.usage);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (user) void refreshUsage();
  }, [user]);
  if (!user) {
    return (
      <Sheet title="Sign in" onClose={onClose}>
        <SignInChoices />
      </Sheet>
    );
  }
  return (
    <Sheet title="Account" onClose={onClose}>
      <div className="grid gap-4 px-1">
        <div className="min-w-0">
          <p className="truncate font-semibold">{user.displayName ?? "Signed in"}</p>
          {user.primaryEmail && !user.primaryEmail.endsWith(".invalid") ? (
            <p className="truncate text-sm text-muted">{user.primaryEmail}</p>
          ) : null}
        </div>
        {usage?.unlimited ? (
          <p className="text-sm text-ink-soft">You have no daily limit.</p>
        ) : usage ? (
          <div className="grid gap-3">
            <Meter label="Photos today" {...usage.photo} />
            <Meter label="Clips today" {...usage.clip} />
            <p className="text-[13px] leading-[18px] text-muted">
              Starts again at midnight, India time. A photo or clip that fails isn’t counted.
            </p>
          </div>
        ) : null}
        {/* Opened from Grok, the next request signs the person straight back in. */}
        {authEnabled && !hasGateSessionMarker() ? (
          <Button
            full
            variant="secondary"
            disabled={leaving}
            onClick={() => {
              setLeaving(true);
              setError("");
              signOut("/login").catch(() => {
                setError("Couldn’t sign you out. Try again.");
                setLeaving(false);
              });
            }}
          >
            {leaving ? "Signing out" : "Sign out"}
          </Button>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm font-semibold text-danger">
            {error}
          </p>
        ) : null}
        <p className="text-xs text-muted">STUDIO {APP_VERSION}</p>
      </div>
    </Sheet>
  );
}

export function AccountButton() {
  const { user, isPending } = useCurrentUserState();
  const [open, setOpen] = useState(false);
  if (!user && isPending) return null;
  return (
    <>
      <button
        type="button"
        aria-label={user ? "Account" : "Sign in"}
        onClick={() => setOpen(true)}
        className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-sm font-bold hover:bg-paper-2"
      >
        {user ? (
          <span className="flex size-9 items-center justify-center rounded-full border border-line bg-paper-2">
            {(user.displayName ?? user.primaryEmail ?? "A").charAt(0).toUpperCase()}
          </span>
        ) : (
          <span className="px-2 underline underline-offset-4">Sign in</span>
        )}
      </button>
      {open ? <AccountSheet user={user} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** One line under a Shoot button. Nothing for an owner, who has no limit. */
export function LeftToday({ kind }: { kind: "photo" | "clip" }) {
  const usage = useUsage((state) => state.usage);
  useEffect(() => {
    void refreshUsage();
  }, []);
  const left = leftToday(usage, kind);
  if (left === null || !usage) return null;
  const noun = kind === "photo" ? "photos" : "clips";
  return (
    <p role="status" className="text-center text-xs font-medium leading-4 text-muted">
      {left
        ? `${left} of ${usage[kind].limit} ${noun} left today`
        : `No ${noun} left today. More after midnight, India time.`}
    </p>
  );
}
