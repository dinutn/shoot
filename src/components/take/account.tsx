import { useEffect, useState } from "react";
import { Sheet } from "@/components/take/parts";
import { Button } from "@/components/ui/button";
import { authEnabled, signOut } from "@/lib/auth/client";
import { hasGateSessionMarker } from "@/lib/auth/gate-session-marker";
import { type AppUser } from "@/lib/auth/use-current-user";
import {
  landingPath,
  OWN_CREDITS,
  SIGN_IN_OPTIONS,
  SignInError,
  startSignIn,
  type SignInOption,
} from "@/lib/take/sign-in";
import { leftToday, refreshUsage, useUsage } from "@/lib/take/usage";
import { APP_VERSION } from "@/lib/take/version";

/** The sign-in buttons, with the waiting and failed states. */
export function SignInChoices({ failed = false }: { failed?: boolean }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(failed ? "Sign-in didn’t finish. Try again." : "");
  async function start(id: SignInOption["id"]) {
    setBusy(id);
    setError("");
    try {
      await startSignIn(id, landingPath());
    } catch (err) {
      setError(err instanceof SignInError ? err.message : "Sign-in didn’t finish. Try again.");
      setBusy("");
    }
  }
  return (
    <div className="grid gap-2" data-explore="">
      <p className="mb-2 text-sm leading-5 text-ink-soft">
        {OWN_CREDITS
          ? "Use your own account. The photos and clips you make use your own Grok credits."
          : "Use your own account to add models and make photos and clips."}
      </p>
      {SIGN_IN_OPTIONS.map((option, index) => (
        <Button
          key={option.id}
          full
          variant={index ? "secondary" : "primary"}
          disabled={Boolean(busy)}
          onClick={() => void start(option.id)}
        >
          {busy === option.id ? "Opening sign-in" : option.label}
        </Button>
      ))}
      {error ? (
        <p role="alert" className="text-sm font-semibold leading-5 text-danger">
          {error}
        </p>
      ) : null}
      <p className="mt-2 text-[13px] leading-[18px] text-muted">
        Each account has its own models, shoots and photos, kept on this device.
      </p>
    </div>
  );
}

export function SignInSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Sign in to create" onClose={onClose}>
      <SignInChoices />
    </Sheet>
  );
}

export function LoginScreen({ failed }: { failed?: boolean }) {
  return (
    <div className="mx-auto max-w-sm pt-10 md:pt-20">
      <h1 className="mb-1 text-[28px] font-bold leading-[34px] tracking-tight">
        Sign in to STUDIO.
      </h1>
      <SignInChoices failed={failed} />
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

function AccountSheet({ user, onClose }: { user: AppUser; onClose: () => void }) {
  const usage = useUsage((state) => state.usage);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void refreshUsage();
  }, []);
  return (
    <Sheet title="Account" onClose={onClose}>
      <div className="grid gap-4 px-1">
        <div className="min-w-0">
          <p className="truncate font-semibold">{user.displayName ?? "Signed in"}</p>
          {user.primaryEmail && !user.primaryEmail.endsWith(".invalid") ? (
            <p className="truncate text-sm text-muted">{user.primaryEmail}</p>
          ) : null}
        </div>
        {OWN_CREDITS ? (
          <p className="text-sm text-ink-soft">What you make uses your own Grok credits.</p>
        ) : usage?.unlimited ? (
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

export function AccountButton({ user }: { user: AppUser }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="Account"
        onClick={() => setOpen(true)}
        className="flex size-11 shrink-0 items-center justify-center rounded-md text-sm font-bold hover:bg-paper-2"
      >
        <span className="flex size-9 items-center justify-center rounded-full border border-line bg-paper-2">
          {(user.displayName ?? user.primaryEmail ?? "A").charAt(0).toUpperCase()}
        </span>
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
  if (OWN_CREDITS || left === null || !usage) return null;
  const noun = kind === "photo" ? "photos" : "clips";
  return (
    <p role="status" className="text-center text-xs font-medium leading-4 text-muted">
      {left
        ? `${left} of ${usage[kind].limit} ${noun} left today`
        : `No ${noun} left today. More after midnight, India time.`}
    </p>
  );
}
