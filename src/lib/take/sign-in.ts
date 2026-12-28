import { signIn } from "@/lib/auth/client";

/**
 * The one place the sign-in buttons call. The screens are finished; what each
 * button does is connected here. See "Sign-in" in HANDOFF.md.
 */
export type SignInOption = { id: "x" | "grok"; label: string };

export const SIGN_IN_OPTIONS: readonly SignInOption[] = [
  { id: "x", label: "Continue with X" },
  { id: "grok", label: "Continue with Grok" },
];

/**
 * Set to true only once every photo, clip and caption is charged to the person
 * who is signed in. It changes what the sign-in screen and Account promise.
 */
export const OWN_CREDITS: boolean = false;

/** A message that is already written for the person reading it. */
export class SignInError extends Error {}

/**
 * Start signing in. Leave the page, or resolve once the session is in place.
 * Throw `SignInError` with plain words when it can't go ahead.
 */
export async function startSignIn(id: SignInOption["id"], returnTo: string): Promise<void> {
  if (id === "x") {
    // Says who someone is. It does not bring their Grok credits.
    await signIn("grok-x", { callbackURL: returnTo, errorCallbackURL: "/login?failed=true" });
    return;
  }
  // TODO(Grok): connect the Grok account sign-in here.
  throw new SignInError("Grok sign-in isn’t connected yet. Use X for now.");
}

/** Where to land after signing in. The sample's own pages don't exist in an account. */
export function landingPath(): string {
  const { pathname, search } = window.location;
  if (pathname.startsWith("/posts/")) {
    const step = new URLSearchParams(search).get("step");
    return step === "edit" || step === "post" ? `/${step}` : "/shoot";
  }
  if (pathname.startsWith("/people")) return "/people";
  return pathname === "/login" ? "/" : pathname;
}
