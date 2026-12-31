/**
 * The limits of agent jobs (SAG-01 step 7), checked in the transaction that inserts the job, under the organisation's
 * agent-jobs lock (`lockOrgAgentJobs`), so two requests cannot both take the last slot or the last dollar:
 *
 * - per person (`SPECS_AGENT_PERSON_JOBS_PER_HOUR`, jobs with `source = 'person'` in the last hour): 429
 *   `rate_limited` with `Retry-After` (when the oldest of them is an hour old);
 * - per organisation and UTC day (`agentDayLimit`): `agentSpendToday` (what finished jobs cost today,
 *   plus the cap of every job not final yet, a reservation) plus the new job's cap must stay within it, else 402
 *   `quota_exceeded` with `details.limitKey: 'specs.agent.daily_cost'`;
 * - concurrency (what the organisation set, else `SPECS_AGENT_ORG_CONCURRENT_JOBS`) is not a refusal: the dispatcher leaves a job `queued` while the
 *   organisation has that many `dispatched` or `running` (`activeRunningJobs`), and a new one lets those that waited longer go first.
 *
 * The decisions are pure functions of what the queries count (`personRateDecision`, `dailyCostDecision`), so the
 * limits and the UTC day boundary are unit-tested without a database (`__tests__/limits.test.ts`). SAG-09's Ask the
 * agent turns count in `agentSpendToday` and take the same lock (specs/agent-chat/limits.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { TEST_AGENT_LIMITS } from '@nexgile/platform-client'
import { agentLimit } from '../../agent-limits/limits.ts'
import { ApiError } from '../../http/errors.ts'
import type { QuotaService } from '../../modules/usage/quotas.ts'

export const HOUR_MS = 3_600_000
export const DAY_MS = 86_400_000

/** The limit keys of `specs_agent_limit_refusals_total{limit}` and the `specs.agent_job.refused` log line. */
export type AgentLimit = 'person_rate' | 'daily_cost' | 'jobs_daily' | 'chat_turns_daily' | 'chat_daily_cost' | 'guest_turns_monthly'

/** The `details.limitKey` of the daily cost refusal (the PLT-11 keys of the plan's checks are their own). */
export const DAILY_COST_LIMIT_KEY = 'specs.agent.daily_cost'
/** What a run that nobody watched keeps instead of it when the rest of the day was only held by other work (`CostDecision.held`). */
export const DAILY_COST_HELD = 'specs.agent.daily_cost.held'

/**
 * Organisations refused at the day's cost limit in the last hour, in this process: `specs_agent_daily_cost_orgs` (the
 * alert "more than 3 organisations in an hour" counts them without an organisation label). Holds org ids only.
 */
const dailyCostRefusals = new Map<string, number>()

export function noteDailyCostRefusal(orgId: string, nowMs: number): void {
  dailyCostRefusals.delete(orgId)
  dailyCostRefusals.set(orgId, nowMs)
  dailyCostRefusedOrgs(nowMs)
}

/** How many organisations were refused at the day's cost limit in the hour before `nowMs` (older entries are dropped). */
export function dailyCostRefusedOrgs(nowMs: number): number {
  // insertion order is refusal order, so the oldest go first
  for (const [orgId, at] of dailyCostRefusals) {
    if (at > nowMs - HOUR_MS) break
    dailyCostRefusals.delete(orgId)
  }
  let n = 0
  for (const at of dailyCostRefusals.values()) if (at <= nowMs) n++
  return n
}

/** Forgets the refusals (tests). */
export function resetDailyCostRefusals(): void {
  dailyCostRefusals.clear()
}

/** Midnight UTC of the day `nowMs` is in, and of the next day. */
export function utcDay(nowMs: number): { start: Date; end: Date } {
  const start = Math.floor(nowMs / DAY_MS) * DAY_MS
  return { start: new Date(start), end: new Date(start + DAY_MS) }
}

/** Dollars kept to 4 decimals (the `numeric(10, 4)` of the table), so sums of many small costs compare exactly. */
export const toCents4 = (usd: number): number => Math.round(usd * 10_000)

export type RateDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number; resetsAt: Date }

/**
 * The per-person rate: `startedAt` are the creation times of the person's own jobs in the last hour (any order).
 * Refused when there are `limit` or more; the next one is allowed when the `limit`-th newest is an hour old.
 */
export function personRateDecision(startedAt: readonly Date[], nowMs: number, limit: number): RateDecision {
  const inWindow = startedAt.map((d) => d.getTime()).filter((t) => t > nowMs - HOUR_MS && t <= nowMs).sort((a, b) => b - a)
  if (inWindow.length < limit) return { allowed: true }
  const freesAt = inWindow[limit - 1]! + HOUR_MS
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((freesAt - nowMs) / 1000)), resetsAt: new Date(freesAt) }
}

/** `held`: the day would have room if what waits or runs now had ended without a cost, so it can have room again in minutes. */
export type CostDecision = { allowed: true; spentUsd: number } | { allowed: false; spentUsd: number; limitUsd: number; resetsAt: Date; held: boolean }

/**
 * The daily cost: `spentUsd` (from `agentDayCost`) plus the new job's cap must be at most the day's limit. `heldUsd` is the part of it that
 * nobody has spent yet.
 */
export function dailyCostDecision(spentUsd: number, jobCapUsd: number, limitUsd: number, nowMs: number, heldUsd = 0): CostDecision {
  const room = toCents4(limitUsd) - toCents4(jobCapUsd) - toCents4(spentUsd)
  if (room >= 0) return { allowed: true, spentUsd }
  return { allowed: false, spentUsd, limitUsd, resetsAt: utcDay(nowMs).end, held: heldUsd > 0 && room + toCents4(heldUsd) >= 0 }
}

/**
 * Serializes the agent-job decisions of one organisation until the transaction ends: the limits of a new job and the
 * concurrency check of the dispatcher (`pg_advisory_xact_lock(hashtext('agent-jobs:' || org_id))`).
 */
export async function lockOrgAgentJobs(tx: OrgTx): Promise<void> {
  await tx.named('specs.agent_jobs.org_lock')`select pg_advisory_xact_lock(hashtext(${`agent-jobs:${tx.orgId}`}))`
}

/**
 * What the organisation's agents cost in the UTC day of `nowMs`, in US dollars: the cost of the jobs that finished
 * that day (as the runner reported it; nothing for a job that never reached a runner), plus the cap of every job not
 * final yet (a reservation, so many jobs started at once cannot pass the limit together). SAG-09's Ask the agent turns
 * count the same way: the cost of the answers that finished that day, plus `max_cost_usd` of each answer streaming; and so do the answers of
 * Studio's assistant (STU-3), the agent's walks through old programs, and its runs of test cases. A run of a hundred cases may cost 20 dollars, so it
 * holds what it spent and the cap of the case it works on (`testRunHolds`), not all of that: the day would be over with its start. Between two cases it
 * holds nothing: two runs that wait for room would else keep each other waiting. So does an automatic review of a pull request that waits for its turn (PRQ-1).
 * A search of a repository goes on for days, so it counts what it spent on this one, and holds the most that its questions at work can still cost (SCN-2).
 * RPO-7.2, OLD-3, WHL-1: but those that work on a long recovery run, check its rules or read the product for its tree, which have a limit of their own; `withRecovery` counts them too
 * (Nexgile's own model has one limit for all of an organisation's agent work).
 */
export const agentSpendToday = async (tx: OrgTx, orgId: string, nowMs: number, opts: { withRecovery?: boolean } = {}): Promise<number> => (await agentDayCost(tx, orgId, nowMs, opts)).spentUsd

/** `agentSpendToday` as `spentUsd`, and what of it is only reserved, for the jobs and answers that have not ended. */
export async function agentDayCost(tx: OrgTx, orgId: string, nowMs: number, opts: { withRecovery?: boolean } = {}): Promise<{ spentUsd: number; heldUsd: number }> {
  if (tx.orgId !== orgId) throw new Error('agentDayCost: the transaction is for another organisation')
  const { start, end } = utcDay(nowMs)
  const counted = opts.withRecovery ? tx.fragment`true` : tx.fragment`not exists (select 1 from recovery_jobs j where j.org_id = m.org_id and j.message_id = m.id)`
  const jobs = opts.withRecovery ? tx.fragment`true` : tx.fragment`(a.kind not in ('read_product', 'product_tree') and not exists (select 1 from rule_verdict_jobs v where v.agent_job_id = a.id))`
  const rows = await tx.named('specs.agent_jobs.spend_today')<{ finished: string | null; reserved: string | null; chatFinished: string | null; chatReserved: string | null; studio: string | null; studioReserved: string | null; others: string | null; othersReserved: string | null }>`
    select
      (select coalesce(sum(coalesce(cost_usd, 0)), 0)::text from agent_jobs a
        where org_id = ${orgId} and finished_at >= ${start} and finished_at < ${end} and ${jobs}) as finished,
      (select coalesce(sum(max_cost_usd), 0)::text from agent_jobs a
        where org_id = ${orgId} and status in ('queued', 'dispatched', 'running') and ${jobs}) as reserved,
      (select coalesce(sum(coalesce(cost_usd, 0)), 0)::text from spec_agent_chat_messages m
        where org_id = ${orgId} and role = 'agent' and finished_at >= ${start} and finished_at < ${end} and ${counted}) as "chatFinished",
      (select coalesce(sum(coalesce(max_cost_usd, 0)), 0)::text from spec_agent_chat_messages m
        where org_id = ${orgId} and status = 'streaming' and ${counted}) as "chatReserved",
      (select coalesce(sum(cost_usd), 0)::text from studio_chat_messages
        where org_id = ${orgId} and role = 'assistant' and status <> 'streaming' and finished_at >= ${start} and finished_at < ${end}) as studio,
      (select coalesce(sum(max_cost_usd), 0)::text from studio_chat_messages
        where org_id = ${orgId} and role = 'assistant' and status = 'streaming') as "studioReserved",
      (select coalesce(sum(cost_usd), 0)::text from (
        select cost_usd from test_agent_runs where org_id = ${orgId} and (status in ('queued', 'running') or (finished_at >= ${start} and finished_at < ${end}))
        union all select cost_usd from lost_program_sessions where org_id = ${orgId} and finished_at >= ${start} and finished_at < ${end}
        union all select cost_usd from pull_request_reviews where org_id = ${orgId} and (status = 'queued' or (finished_at >= ${start} and finished_at < ${end}))
        union all select day_cost_usd from code_searches where org_id = ${orgId} and day = ${start}::date) o) as others,
      (select coalesce(sum(usd), 0)::text from (
        select greatest(least(${TEST_AGENT_LIMITS.executionMaxCostUsd}::numeric, max_cost_usd - cost_usd), 0) as usd from test_agent_runs
          where org_id = ${orgId} and status in ('queued', 'running') and current_execution_id is not null
        union all select max_cost_usd from lost_program_sessions where org_id = ${orgId} and status in ('queued', 'running')
        union all select max_cost_usd from pull_request_reviews where org_id = ${orgId} and status = 'running'
        union all select p.max_cost_usd from code_searches s join code_search_parts p on p.org_id = s.org_id and p.search_id = s.id where s.org_id = ${orgId} and s.status in ('queued', 'running', 'stopping') and p.status = 'works') h) as "othersReserved"`
  const row = rows[0]
  const sum = (...parts: Array<string | null | undefined>) => parts.reduce((all, v) => all + toCents4(Number(v ?? 0)), 0)
  const held = sum(row?.reserved, row?.chatReserved, row?.studioReserved, row?.othersReserved)
  return { spentUsd: (sum(row?.finished, row?.chatFinished, row?.studio, row?.others) + held) / 10_000, heldUsd: held / 10_000 }
}

/** What a run of test cases that has not ended holds of the day beside what it spent (the same as in `agentDayCost`). */
export const testRunHolds = (run: { currentExecutionId: string | null; costUsd: number; maxCostUsd: number }): number => (run.currentExecutionId === null ? 0 : Math.max(0, Math.min(TEST_AGENT_LIMITS.executionMaxCostUsd, run.maxCostUsd - run.costUsd)))

/**
 * Whether the day has room for one more piece of work that costs at most `capUsd`, and how much is left. For the work of the agent that is no job: the
 * test cases and the walks through old programs, which run on a connection of the organisation. Under `lockOrgAgentJobs`. `ownUsd` is what the asker
 * holds itself.
 */
export async function askDay(tx: OrgTx, orgDailyCostUsd: number, capUsd: number, nowMs: number, ownUsd = 0): Promise<{ spend: CostDecision; roomUsd: number; raisable: boolean }> {
  const { limitUsd, raisable } = await agentDayLimit(tx, { config: { orgDailyCostUsd } }, false)
  const today = await agentDayCost(tx, tx.orgId, nowMs)
  const spentUsd = (toCents4(today.spentUsd) - toCents4(ownUsd)) / 10_000
  return { spend: dailyCostDecision(spentUsd, capUsd, limitUsd, nowMs, Math.max(0, today.heldUsd - ownUsd)), roomUsd: (toCents4(limitUsd) - toCents4(spentUsd)) / 10_000, raisable }
}

/** The room that `askDay` finds for a new piece of work, in dollars; 402 `quota_exceeded` without any. */
export async function needRoomToday(tx: OrgTx, orgDailyCostUsd: number, capUsd: number, nowMs: number): Promise<number> {
  await lockOrgAgentJobs(tx)
  const { spend, roomUsd, raisable } = await askDay(tx, orgDailyCostUsd, capUsd, nowMs)
  if (spend.allowed) return roomUsd
  noteDailyCostRefusal(tx.orgId, nowMs)
  throw dayCostRefusal("The organisation's agents reached today's cost limit.", spend, raisable)
}

/** The creation times of the jobs `userId` started (`source = 'person'`) in the hour before `nowMs`. */
export async function personJobsLastHour(tx: OrgTx, userId: string, nowMs: number): Promise<Date[]> {
  const rows = await tx.named('specs.agent_jobs.person_hour')<{ createdAt: Date }>`
    select created_at as "createdAt" from agent_jobs
    where org_id = ${tx.orgId} and requested_by = ${userId} and source = 'person' and created_at > ${new Date(nowMs - HOUR_MS)}`
  return rows.map((r) => r.createdAt)
}

/** Jobs of the organisation that hold a runner slot now (`dispatched` or `running`). */
export async function activeRunningJobs(tx: OrgTx): Promise<number> {
  const rows = await tx.named('specs.agent_jobs.running_count')<{ n: number }>`
    select count(*)::int as n from agent_jobs where org_id = ${tx.orgId} and status in ('dispatched', 'running')`
  return rows[0]?.n ?? 0
}

/**
 * What an organisation's agent work may cost in a UTC day: what its owners and admins set, else
 * `SPECS_AGENT_ORG_DAILY_COST_USD`. ACC-5: on Nexgile's own model no more than `PLATFORM_HOSTED_MODEL_DAILY_COST_USD`
 * (ADR 0018), and then nobody in the organisation can raise it.
 */
export async function agentDayLimit(
  tx: OrgTx,
  env: { config: { orgDailyCostUsd: number }; hostedModel?: { config: { dailyCostUsd: number } | null } },
  onHostedModel: boolean,
): Promise<{ limitUsd: number; raisable: boolean }> {
  const own = await agentLimit(tx, 'specsDayUsd', env.config.orgDailyCostUsd)
  const hosted = (onHostedModel ? env.hostedModel?.config?.dailyCostUsd : undefined) ?? Infinity
  return { limitUsd: Math.min(hosted, own), raisable: own < hosted }
}

/**
 * 402 for a day whose cost is reached; `raisable`: the organisation's owners and admins can set a higher limit. `held`: only because of what the
 * work of others that runs now may cost (each answer reserves its cap), so whoever asks again in some minutes may get their answer; without
 * it fifty people who ask at the same time read that the day is over.
 */
export function dayCostRefusal(message: string, spend: Extract<CostDecision, { allowed: false }>, raisable: boolean): ApiError {
  return new ApiError('quota_exceeded', spend.held ? "The agent's work that runs now may take the rest of today's cost limit. Try again when some of it has ended." : message, {
    details: { ...(spend.held ? { held: true } : {}), limitKey: DAILY_COST_LIMIT_KEY, limit: spend.limitUsd, used: Math.round(spend.spentUsd * 1e4) / 1e4, resetsAt: spend.resetsAt.toISOString(), raisable },
  })
}

/**
 * ACC-5: on Nexgile's own model, the plan's monthly cost of platform usage (`ai.cost_estimate_microusd.monthly`, which
 * counts `connectionKind = platform`) must leave room for the job's or answer's cap: else 402 `quota_exceeded` with that
 * limit key (PLT-11's refusal). No limit on the plan (the default until prices exist): nothing is refused.
 */
export async function refusePastHostedPlanCap(env: { quotas?: Pick<QuotaService, 'check' | 'refusal'> }, tx: OrgTx, capUsd: number, requestId: string | null): Promise<void> {
  if (!env.quotas) return
  const q = await env.quotas.check(tx, 'ai.cost_estimate_microusd.monthly', { adding: Math.round(capUsd * 1e6) })
  if (!q.allowed) throw await env.quotas.refusal(tx, 'ai.cost_estimate_microusd.monthly', q, { requestId })
}
