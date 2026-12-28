import { getSql } from "@/lib/db";

/**
 * Daily limits per signed-in person. Every call to xAI spends the app owner's
 * allowance, so nothing that costs may run without `charge` saying yes.
 */
export type UsageKind = "photo" | "clip" | "help";

const DEFAULT_LIMITS: Record<UsageKind, number> = { photo: 20, clip: 3, help: 100 };
const LIMIT_ENV: Record<UsageKind, string> = {
  photo: "DAILY_PHOTO_LIMIT",
  clip: "DAILY_CLIP_LIMIT",
  help: "DAILY_HELP_LIMIT",
};
/** The day turns over at midnight here. */
const RESET_ZONE = "Asia/Kolkata";
/** The same shoot may restart after a dropped connection, but not without end. */
const MAX_ATTEMPTS = 3;

const LIMIT_REACHED: Record<UsageKind, string> = {
  photo: "You’ve used all your photos for today. You get more after midnight, India time.",
  clip: "You’ve used all your clips for today. You get more after midnight, India time.",
  help: "You’ve reached today’s limit for photo checks, captions and voices. Try again after midnight, India time.",
};

export function limitFor(kind: UsageKind): number {
  const raw = process.env[LIMIT_ENV[kind]]?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_LIMITS[kind];
}

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: RESET_ZONE }).format(new Date());
}

/** `OWNER_EMAILS` (comma separated) names the people who have no daily limit. */
async function isOwner(userId: string): Promise<boolean> {
  const owners = (process.env.OWNER_EMAILS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (!owners.length) return false;
  const sql = await getSql();
  const rows = await sql<{ email: string }>`
    select "email" from "user" where "id" = ${userId} and "emailVerified" = true`;
  return owners.includes(rows[0]?.email.toLowerCase() ?? "");
}

export type Charge = { ok: true } | { ok: false; error: string };

/** Count one request before it runs. The same `id` is only counted once. */
export async function charge(
  userId: string,
  kind: UsageKind,
  id: string = crypto.randomUUID(),
): Promise<Charge> {
  const sql = await getSql();
  const day = today();
  const entry = await sql<{ attempts: number }>`
    insert into usage_entry (user_id, id, kind, day) values (${userId}, ${id}, ${kind}, ${day})
    on conflict (user_id, id) do update set attempts = usage_entry.attempts + 1
      where usage_entry.attempts < ${MAX_ATTEMPTS} and usage_entry.kind = ${kind}
    returning attempts`;
  if (!entry.length)
    return { ok: false, error: "That didn’t finish after three tries. Start it again." };
  if (entry[0].attempts > 1) return { ok: true };
  const limit = (await isOwner(userId)) ? 1_000_000 : limitFor(kind);
  // One statement, so requests that arrive together can't both take the last one.
  const counted = limit
    ? await sql<{ used: number }>`
        insert into daily_usage (user_id, day, kind, used) values (${userId}, ${day}, ${kind}, 1)
        on conflict (user_id, day, kind) do update set used = daily_usage.used + 1
          where daily_usage.used < ${limit}
        returning used`
    : [];
  if (!counted.length) {
    await sql`delete from usage_entry where user_id = ${userId} and id = ${id}`;
    return { ok: false, error: LIMIT_REACHED[kind] };
  }
  if (counted[0].used === 1) {
    await sql`delete from usage_entry
      where user_id = ${userId} and created_at < now() - interval '30 days'`;
  }
  return { ok: true };
}

/**
 * Give back a request that produced nothing. Works once per request, and only
 * up to one day's limit, so failing on purpose is not a way around it.
 */
export async function refund(userId: string, id: string): Promise<void> {
  const sql = await getSql();
  const rows = await sql<{ kind: UsageKind; day: string }>`
    delete from usage_entry where user_id = ${userId} and id = ${id} returning kind, day`;
  const entry = rows[0];
  if (!entry) return;
  await sql`
    update daily_usage set used = used - 1, refunded = refunded + 1
    where user_id = ${userId} and day = ${entry.day} and kind = ${entry.kind}
      and used > 0 and refunded < ${limitFor(entry.kind)}`;
}

/** File a started clip under its xAI request id, which is what the app polls. */
export async function fileClip(userId: string, id: string, requestId: string): Promise<void> {
  const sql = await getSql();
  await sql`update usage_entry set id = ${`clip:${requestId}`}
    where user_id = ${userId} and id = ${id}`;
}

export async function ownsClip(userId: string, requestId: string): Promise<boolean> {
  const sql = await getSql();
  const rows = await sql`select 1 from usage_entry
    where user_id = ${userId} and id = ${`clip:${requestId}`}`;
  return rows.length > 0;
}

export type Usage = {
  unlimited: boolean;
  photo: { used: number; limit: number };
  clip: { used: number; limit: number };
};

export async function usageToday(userId: string): Promise<Usage> {
  const sql = await getSql();
  const rows = await sql<{ kind: string; used: number }>`
    select kind, used from daily_usage where user_id = ${userId} and day = ${today()}`;
  const used = (kind: UsageKind) => rows.find((row) => row.kind === kind)?.used ?? 0;
  return {
    unlimited: await isOwner(userId),
    photo: { used: used("photo"), limit: limitFor("photo") },
    clip: { used: used("clip"), limit: limitFor("clip") },
  };
}
