import { getSql } from "@/lib/db";

/**
 * Each signed-in person is counted, but there is no per-day cap. A failed
 * request can still be given back, and a clip can still be checked against
 * the account that started it.
 */
export type UsageKind = "photo" | "clip" | "help";

/** The day turns over at midnight here. */
const RESET_ZONE = "Asia/Kolkata";
/** The same shoot may restart after a dropped connection, but not without end. */
const MAX_ATTEMPTS = 3;

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: RESET_ZONE }).format(new Date());
}

/** The id every visitor shares while sign-in is switched off, in a workspace only. */
const SIGN_IN_OFF = "dev-user";

/**
 * Who may spend the app's own `XAI_API_KEY`: the owner's accounts, and nobody
 * else. They are listed in `app_owner`, or by email in `OWNER_EMAILS`.
 */
async function isOwner(userId: string): Promise<boolean> {
  if (userId === SIGN_IN_OFF) return true;
  const sql = await getSql();
  await sql`insert into app_owner (user_id)
    select ${userId} where not exists (select 1 from app_owner) on conflict do nothing`;
  const listed = await sql`select 1 from app_owner where user_id = ${userId}`;
  if (listed.length) return true;
  const owners = (process.env.OWNER_EMAILS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (!owners.length) return false;
  const rows = await sql<{ email: string }>`
    select "email" from "user" where "id" = ${userId} and "emailVerified" = true`;
  return owners.includes(rows[0]?.email.toLowerCase() ?? "");
}

export type Charge = { ok: true } | { ok: false; error: string };

const NO_CREDITS =
  "Your own Grok credits aren’t connected yet, so STUDIO can’t make this. Nothing was charged.";

/**
 * Allow and count one request before it runs. Every call to xAI goes through
 * here, so this is where someone without credits of their own is stopped. The
 * same `id` is only counted once.
 */
export async function charge(
  userId: string,
  kind: UsageKind,
  id: string = crypto.randomUUID(),
): Promise<Charge> {
  if (!(await isOwner(userId))) return { ok: false, error: NO_CREDITS };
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
  await sql`
    insert into daily_usage (user_id, day, kind, used) values (${userId}, ${day}, ${kind}, 1)
    on conflict (user_id, day, kind) do update set used = daily_usage.used + 1`;
  if (entry[0].attempts === 1) {
    await sql`delete from usage_entry
      where user_id = ${userId} and created_at < now() - interval '30 days'`;
  }
  return { ok: true };
}

/**
 * Give back a request that produced nothing. Works once per request.
 */
export async function refund(userId: string, id: string): Promise<void> {
  const sql = await getSql();
  const rows = await sql<{ kind: UsageKind; day: string }>`
    delete from usage_entry where user_id = ${userId} and id = ${id} returning kind, day`;
  const entry = rows[0];
  if (!entry) return;
  await sql`
    update daily_usage set used = used - 1, refunded = refunded + 1
    where user_id = ${userId} and day = ${entry.day} and kind = ${entry.kind} and used > 0`;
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
  /** False until this person has credits the app can use. */
  canCreate: boolean;
  photosToday: number;
  clipsToday: number;
};

export async function usageToday(userId: string): Promise<Usage> {
  const sql = await getSql();
  const rows = await sql<{ kind: string; used: number }>`
    select kind, used from daily_usage where user_id = ${userId} and day = ${today()}`;
  const used = (kind: UsageKind) => rows.find((row) => row.kind === kind)?.used ?? 0;
  return {
    canCreate: await isOwner(userId),
    photosToday: used("photo"),
    clipsToday: used("clip"),
  };
}
