import { create } from "zustand";
import { readUsage } from "@/lib/take/functions";

type Usage = Awaited<ReturnType<typeof readUsage>>;

export const useUsage = create<{ usage: Usage | null }>(() => ({ usage: null }));

/** Ask the server what is left today. Quiet on failure: the server still decides. */
export async function refreshUsage(): Promise<void> {
  const usage = await readUsage().catch(() => null);
  if (usage) useUsage.setState({ usage });
}

export function leftToday(usage: Usage | null, kind: "photo" | "clip"): number | null {
  if (!usage || usage.unlimited) return null;
  return Math.max(0, usage[kind].limit - usage[kind].used);
}

/** Words for an error. A signed-out server call arrives as "Unauthorized". */
export function errorWords(error: unknown, fallback = "Something went wrong."): string {
  if (!(error instanceof Error) || !error.message) return fallback;
  return error.message === "Unauthorized"
    ? "You’re signed out. Sign in to carry on."
    : error.message;
}
