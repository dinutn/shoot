import { useEffect, useState } from "react";
import { SignInSheet } from "@/components/take/account";

const CONTROLS =
  "button, input, textarea, select, label, summary, [role='button'], [contenteditable]";

/** Links and anything marked `data-explore` only look, so a visitor may use them. */
function acts(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(CONTROLS)) && !target.closest("[data-explore], a[href]");
}

/**
 * Lets a visitor look around, and asks them to sign in the moment they try to
 * do something. It works on every screen without each button knowing about it:
 * a new button asks for sign-in unless it is marked `data-explore`.
 *
 * This is manners, not security. The server refuses signed-out requests itself.
 */
export function VisitorGuard() {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    const block = (event: Event) => {
      if (!acts(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const ask = (event: Event) => {
      if (!acts(event.target)) return;
      block(event);
      setAsking(true);
    };
    const keys = (event: KeyboardEvent) => {
      // A focused menu changes with the keyboard and never sends a click.
      if (event.target instanceof HTMLSelectElement && event.key !== "Tab") ask(event);
    };
    const asks = ["click", "beforeinput", "paste", "drop", "submit"] as const;
    for (const name of asks) window.addEventListener(name, ask, true);
    window.addEventListener("mousedown", block, true);
    window.addEventListener("keydown", keys, true);
    return () => {
      for (const name of asks) window.removeEventListener(name, ask, true);
      window.removeEventListener("mousedown", block, true);
      window.removeEventListener("keydown", keys, true);
    };
  }, []);
  return asking ? <SignInSheet onClose={() => setAsking(false)} /> : null;
}

/** The bar above the header. `lapsed` means someone was signed in and no longer is. */
export function VisitorBanner({ lapsed }: { lapsed: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bg-ink text-card">
      <div className="mx-auto flex min-h-[52px] max-w-5xl items-center justify-between gap-3 px-5 py-1">
        <p className="text-[13px] font-medium leading-[18px]">
          {lapsed ? "You’re signed out." : "You’re looking at a sample. Sign in to make your own."}
        </p>
        <button
          type="button"
          data-explore=""
          onClick={() => setOpen(true)}
          className="min-h-11 shrink-0 rounded-sm bg-card px-4 text-sm font-semibold text-ink"
        >
          Sign in
        </button>
      </div>
      {open ? <SignInSheet onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
