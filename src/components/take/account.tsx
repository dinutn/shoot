import { useEffect, useState } from "react";
import { Sheet, Switch } from "@/components/take/parts";
import { SENSITIVITIES, useAdmin } from "@/lib/take/admin";
import { imageEngineStatus } from "@/lib/take/functions";
import { ExportSheet, ImportSheet } from "@/components/take/transfer";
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
import { refreshUsage, useUsage } from "@/lib/take/usage";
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

function AccountSheet({ user, onClose }: { user: AppUser; onClose: () => void }) {
  const usage = useUsage((state) => state.usage);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  const [moving, setMoving] = useState<"" | "out" | "in">("");
  const bodyEdits = useAdmin((state) => state.bodyEdits);
  const sensitivity = useAdmin((state) => state.sensitivity);
  const engine = useAdmin((state) => state.engine);
  const loadAdmin = useAdmin((state) => state.load);
  const setBodyEdits = useAdmin((state) => state.setBodyEdits);
  const setSensitivity = useAdmin((state) => state.setSensitivity);
  const setEngine = useAdmin((state) => state.setEngine);
  const [cloudflare, setCloudflare] = useState<boolean | null>(null);
  const [schnell, setSchnell] = useState<boolean | null>(null);
  const [schnellQuota, setSchnellQuota] = useState<{
    day: string;
    used: number;
    remaining: number;
    limit: number;
    source: "account" | "local";
  } | null>(null);
  useEffect(() => {
    void refreshUsage();
    loadAdmin();
    void imageEngineStatus()
      .then((status) => {
        setCloudflare(status.cloudflare);
        setSchnell(status.schnell);
        setSchnellQuota(status.schnellQuota ?? null);
      })
      .catch(() => {
        setCloudflare(false);
        setSchnell(false);
        setSchnellQuota(null);
      });
  }, [loadAdmin]);
  if (moving === "out") return <ExportSheet onClose={onClose} />;
  if (moving === "in") return <ImportSheet onClose={onClose} />;
  return (
    <Sheet title="Account" onClose={onClose}>
      <div className="grid gap-4 px-1">
        <div className="min-w-0">
          <p className="truncate font-semibold">{user.displayName ?? "Signed in"}</p>
          {user.primaryEmail && !user.primaryEmail.endsWith(".invalid") ? (
            <p className="truncate text-sm text-muted">{user.primaryEmail}</p>
          ) : null}
        </div>
        <div className="grid gap-1">
          <p className="text-sm font-semibold">
            {usage?.canCreate === false ? "Your Grok credits" : "Available credits"}
          </p>
          <p className="text-sm text-ink-soft">
            {usage?.canCreate === false
              ? "Not connected yet. You can look around and set up models and shoots, but making photos and clips needs your own credits."
              : usage && usage.credits !== null
                ? (usage.credits / 100).toLocaleString("en-US", {
                    style: "currency",
                    currency: "USD",
                  })
                : "The balance isn’t available from this key yet."}
          </p>
        </div>
        <div className="grid gap-3 border-t border-line pt-4">
          <div>
            <p className="text-sm font-semibold">Admin</p>
            <p className="mt-1 text-[13px] leading-[18px] text-muted">
              These apply on this device, for every model and shoot.
            </p>
          </div>
          <Switch
            label="Body shape"
            note="AI models only. Select and change sizes, bust or chest, and glute."
            on={bodyEdits}
            onToggle={() => setBodyEdits(!bodyEdits)}
          />
          <div>
            <p className="text-sm font-semibold">Image engine</p>
            <p className="mt-1 text-[13px] leading-[18px] text-muted">
              Shoots use this. Grok is the default. Video, readings, and face cleanup stay on Grok.
              Grok and Cloudflare FLUX 3.1 get the same prompt and reference photos.
              Cloudflare Free (FLUX.1 schnell) gets the prompt only, with no reference photos.
            </p>
            <div className="mt-2 grid gap-2" role="radiogroup" aria-label="Image engine">
              {(
                [
                  { id: "grok" as const, label: "Grok", note: "Imagine. Uses your Grok credits." },
                  {
                    id: "cloudflare" as const,
                    label: "Cloudflare",
                    note: cloudflare
                      ? "FLUX 3.1. Enabled on the server."
                      : "Not enabled. It stays off until the server is tested and switched on.",
                  },
                  {
                    id: "cloudflare-schnell" as const,
                    label: "Cloudflare Free (FLUX.1 schnell)",
                    note: schnell
                      ? schnellQuota
                        ? `Text only, square 1024×1024, dev testing. Today (${schnellQuota.day} UTC): ${schnellQuota.used} / ${schnellQuota.limit.toLocaleString()} neurons used (${schnellQuota.remaining} remaining; resets 00:00 UTC / 05:30 IST${schnellQuota.source === "local" ? ", STUDIO calls only" : ""}). Blocked before paid usage.`
                        : "Text only, square 1024×1024, limited free daily quota. About 57 images a day fit in the account’s shared 10,000 free neurons (172.8 per image at 4 steps). Enabled on the server."
                      : "Text only, square 1024×1024, limited free daily quota. Not enabled. It stays off until the server is switched on.",
                  },
                ]
              ).map((choice) => {
                const blocked =
                  (choice.id === "cloudflare" && cloudflare !== true) ||
                  (choice.id === "cloudflare-schnell" && schnell !== true);
                const on = engine === choice.id;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={blocked}
                    onClick={() => {
                      if (!blocked) setEngine(choice.id);
                    }}
                    className="flex items-start gap-3 rounded-md py-1 text-left disabled:opacity-50"
                  >
                    <span
                      className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-ink" : "border-[#8a8a8a]"}`}
                    >
                      {on ? <span className="size-2.5 rounded-full bg-ink" /> : null}
                    </span>
                    <span>
                      <span className="block text-sm font-semibold">{choice.label}</span>
                      <span className="mt-0.5 block text-[13px] leading-[18px] text-muted">{choice.note}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {(engine === "cloudflare" && cloudflare !== true) ||
            (engine === "cloudflare-schnell" && schnell !== true) ? (
              <p className="mt-2 text-[13px] leading-[18px] text-danger">
                Cloudflare is selected on this device, but the server has not enabled it. A shoot
                will stop and will not switch to Grok by itself.
              </p>
            ) : null}
          </div>
          <div>
            <p className="text-sm font-semibold">Content sensitivity</p>
            <p className="mt-1 text-[13px] leading-[18px] text-muted">
              How sensual the clothing and pose may be. A shoot never goes past this, and never
              makes prohibited sexual content.
            </p>
            <div className="mt-2 grid gap-2" role="radiogroup" aria-label="Content sensitivity">
              {SENSITIVITIES.map((level) => {
                const on = sensitivity === level.id;
                return (
                  <button
                    key={level.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setSensitivity(level.id)}
                    className="flex items-start gap-3 rounded-md py-1 text-left"
                  >
                    <span
                      className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-ink" : "border-[#8a8a8a]"}`}
                    >
                      {on ? <span className="size-2.5 rounded-full bg-ink" /> : null}
                    </span>
                    <span>
                      <span className="block text-sm font-semibold">{level.label}</span>
                      <span className="mt-0.5 block text-[13px] leading-[18px] text-muted">
                        {level.note}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <div className="grid gap-2">
          <p className="text-sm font-semibold">Move to another login</p>
          <p className="text-sm text-ink-soft">
            Export models and shoots to a file, then import it in the other login.
          </p>
          <div className="mt-1 grid grid-cols-2 gap-2.5">
            <Button variant="secondary" onClick={() => setMoving("out")}>
              Export
            </Button>
            <Button variant="secondary" onClick={() => setMoving("in")}>
              Import
            </Button>
          </div>
        </div>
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

/** One line under a Shoot button. The balance is the xAI account, not a daily cap. */
export function LeftToday() {
  const usage = useUsage((state) => state.usage);
  useEffect(() => {
    void refreshUsage();
  }, []);
  const credits = usage?.credits;
  if (!usage) return null;
  if (!usage.canCreate)
    return (
      <p role="status" className="text-center text-xs font-semibold leading-4 text-danger">
        Your own Grok credits aren’t connected yet.
      </p>
    );
  if (credits === null || credits === undefined) return null;
  return (
    <p role="status" className="text-center text-xs font-medium leading-4 text-muted">
      Available credits{" "}
      {(credits / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })}
    </p>
  );
}
