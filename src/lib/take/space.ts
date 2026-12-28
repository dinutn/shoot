import type { AppUser } from "@/lib/auth/use-current-user";
import { landingPath } from "@/lib/take/sign-in";

/**
 * Each account has its own files in this browser. The first account to sign in
 * keeps the files saved before sign-in existed; everyone else starts empty.
 *
 * Files follow the account's email, not its user id: the workspace preview
 * makes new ids whenever its server restarts, which would strand the files.
 */
const FIRST_KEY = "studio-first-account";
const DEV = "dev";
const SAMPLE = "sample";

let account = "";
let suffix = "";

/** A short, stable code, so emails are not written into storage names. */
function code(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charCodeAt(i);
    a = Math.imul(a ^ char, 2654435761);
    b = Math.imul(b ^ char, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(36) + (a >>> 0).toString(36);
}

/** Point storage at this person's files. Call before anything reads or saves. */
export function openSpace(user: AppUser): void {
  if (typeof window === "undefined") return;
  const next = user.isDevFallback ? DEV : code((user.primaryEmail || user.id).trim().toLowerCase());
  if (next === account) return;
  if (account) {
    // Someone else signed in on this page. Reload, so none of the last
    // person's work is left in memory or saved into the wrong files.
    if (account === SAMPLE) window.location.replace(landingPath());
    else window.location.reload();
    return;
  }
  account = next;
  let first = "";
  try {
    first = localStorage.getItem(FIRST_KEY) ?? "";
    if (!first && next !== DEV) {
      localStorage.setItem(FIRST_KEY, next);
      first = next;
    }
  } catch {
    // Storage refused. Fall through to files of this account's own.
  }
  suffix = next === DEV || first === next ? "" : `-${next}`;
}

/** A visitor who hasn't signed in gets a sample, in storage of its own. */
export function openSampleSpace(): void {
  if (typeof window === "undefined" || account) return;
  account = SAMPLE;
  suffix = "-sample-1";
}

export function isSampleSpace(): boolean {
  return account === SAMPLE;
}

/** The storage name for the signed-in person's copy of `base`. */
export function spaceName(base: string): string {
  if (!account) throw new Error("Sign in to open your files.");
  return base + suffix;
}
