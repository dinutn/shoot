import { getSql } from "@/lib/db";
import {
  SCHNELL_DAILY_FREE_NEURONS,
  SCHNELL_NEURONS,
  SCHNELL_RESERVE_FACTOR,
  SCHNELL_STEPS,
} from "@/lib/take/cloudflare";

export type SchnellQuota = {
  /** UTC calendar day (YYYY-MM-DD). Workers AI daily free neurons reset at 00:00 UTC (05:30 IST). */
  day: string;
  used: number;
  remaining: number;
  limit: number;
  /** Conservative per-image neuron reservation checked before calling Cloudflare. */
  reservePerImage: number;
  /** "account" when Cloudflare GraphQL Analytics is readable by the token; "local" for STUDIO's DB counter. */
  source: "account" | "local";
};

export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export const SCHNELL_RESERVE_NEURONS = Math.ceil(
  SCHNELL_NEURONS[SCHNELL_STEPS] * SCHNELL_RESERVE_FACTOR,
);

let tableReady: Promise<void> | null = null;

async function ensureTable(): Promise<void> {
  tableReady ??= (async () => {
    const sql = await getSql();
    await sql`create table if not exists cf_daily_neurons (
      day text primary key,
      neurons double precision not null default 0,
      images integer not null default 0,
      updated_at timestamptz not null default now()
    )`;
  })().catch((err) => {
    tableReady = null;
    throw err;
  });
  return tableReady;
}

async function readLocalNeurons(day: string): Promise<number> {
  await ensureTable();
  const sql = await getSql();
  const rows = await sql<{ neurons: number | string }>`
    select neurons from cf_daily_neurons where day = ${day}`;
  const raw = rows[0]?.neurons;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

async function queryCloudflareAccountNeurons(
  day: string,
): Promise<{ ok: true; used: number } | { ok: false }> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
  if (!account || !token) return { ok: false };
  const query = `query($accountTag: String!, $day: Date!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        aiInferenceAdaptiveGroups(limit: 100, filter: { date_geq: $day, date_leq: $day }) {
          sum { totalNeurons }
        }
      }
    }
  }`;
  try {
    const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables: { accountTag: account, day } }),
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return { ok: false };
    const json = (await res.json().catch(() => null)) as {
      errors?: unknown[];
      data?: {
        viewer?: {
          accounts?: Array<{
            aiInferenceAdaptiveGroups?: Array<{ sum?: { totalNeurons?: number } }>;
          }>;
        };
      };
    } | null;
    if (!json || (Array.isArray(json.errors) && json.errors.length > 0)) return { ok: false };
    const groups = json.data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups;
    if (!Array.isArray(groups)) return { ok: false };
    let total = 0;
    for (const g of groups) {
      const v = g?.sum?.totalNeurons;
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) total += v;
    }
    return { ok: true, used: total };
  } catch {
    return { ok: false };
  }
}

export async function readSchnellQuota(): Promise<SchnellQuota> {
  const day = utcDay();
  const [localUsed, gql] = await Promise.all([
    readLocalNeurons(day).catch(() => 0),
    queryCloudflareAccountNeurons(day),
  ]);
  const used = round2(gql.ok ? Math.max(gql.used, localUsed) : localUsed);
  const remaining = round2(Math.max(0, SCHNELL_DAILY_FREE_NEURONS - used));
  return {
    day,
    used,
    remaining,
    limit: SCHNELL_DAILY_FREE_NEURONS,
    reservePerImage: SCHNELL_RESERVE_NEURONS,
    source: gql.ok ? "account" : "local",
  };
}

export type QuotaCheck =
  | { allowed: true; quota: SchnellQuota }
  | { allowed: false; quota: SchnellQuota; error: string };

/**
 * Guard before every schnell call: refuse before any paid usage if the next image
 * would exceed the 10,000 free neurons/day UTC allowance.
 */
export async function checkSchnellQuota(): Promise<QuotaCheck> {
  const quota = await readSchnellQuota();
  if (quota.used + quota.reservePerImage > quota.limit) {
    return {
      allowed: false,
      quota,
      error: `Cloudflare Free daily neuron allowance is exhausted (${quota.used} / ${quota.limit} used on ${quota.day} UTC; resets at 00:00 UTC / 05:30 IST). Blocked to prevent paid usage. Nothing was charged.`,
    };
  }
  return { allowed: true, quota };
}

/** Persist neurons consumed by one completed STUDIO schnell call for the current UTC day. */
export async function recordSchnellNeurons(
  neurons: number,
  priorAccountUsed: number = 0,
): Promise<{ totalToday: number; billing: "free" | "paid" }> {
  const day = utcDay();
  const safe = Number.isFinite(neurons) && neurons >= 0 ? neurons : SCHNELL_NEURONS[SCHNELL_STEPS];
  let localTotal = safe;
  try {
    await ensureTable();
    const sql = await getSql();
    const rows = await sql<{ neurons: number | string }>`
      insert into cf_daily_neurons (day, neurons, images, updated_at)
      values (${day}, ${safe}, 1, now())
      on conflict (day) do update set
        neurons = cf_daily_neurons.neurons + ${safe},
        images = cf_daily_neurons.images + 1,
        updated_at = now()
      returning neurons`;
    const n = Number(rows[0]?.neurons);
    if (Number.isFinite(n) && n >= 0) localTotal = n;
  } catch {
    localTotal = priorAccountUsed + safe;
  }
  const totalToday = round2(Math.max(localTotal, priorAccountUsed + safe));
  return {
    totalToday,
    billing: totalToday <= SCHNELL_DAILY_FREE_NEURONS ? "free" : "paid",
  };
}
