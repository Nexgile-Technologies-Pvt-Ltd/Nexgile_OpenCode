/**
 * Budgets in money for an organisation and for its people (CTL-1, docs/cloud/budgets.md), whoever pays the model. What they allow is in
 * `budget-rules.ts`, what was spent in `spend.ts`; here is who asks:
 *
 * - `endFor` / `requireRoom`: before anything starts that costs (a chat, an agent's job, a run, a call to a runner);
 * - `ask`: a runner, before each call to a model (`runner.spend`). It gets a purse with a small amount, which is held until the use is reported;
 * - `tell`: after each use, whether a budget is warned or at its end now: the person, or the owners and admins, hear it once a period;
 * - `settle`: a purse that nobody asked about for half an hour, or that was closed ten minutes ago, is settled: what it used and never reported counts.
 *
 * Decisions about one organisation come one after the other (`lockSpend`), so that twenty threads that ask at once cannot each get the last dollar.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { BudgetEnd, SpendWork } from '@nexgile/platform-client'
import type { RunnerSpendAnswer, RunnerSpendPurse, RunnerSpendState } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import { workspaceRoleFor } from '../runners/access.ts'
import { budgetsFor, decide, endedOf, stateOf, toUsd, type BudgetRow, type Standing } from './budget-rules.ts'
import { spanOf, type Span } from './local-days.ts'
import type { UsageMetrics } from './metrics.ts'
import { budgetsVersion, ensureHistory, lockSpend, ORG_SUBJECT, personSubject, recordGap, sumsOf, type SumAsked } from './spend.ts'

export const BUDGETS_FLAG = 'cloud.person_budgets'
/** When a runner that has to wait asks again. */
export const WAIT_MS = 1500
/** A purse without a word from its runner for this long is one of a runner that is gone. */
export const SILENT_MS = 30 * 60_000
/** How long the last reports of use may take after a purse was closed. */
export const LAST_REPORTS_MS = 10 * 60_000
/** What one purse may lack without anybody being told: a workspace that was killed in the middle of a call. */
export const GAP_NOTICED = 10_000
/** How much lower than the runner's own measure a report may be. */
export const MEASURE_OFF = 0.25
/** Settled purses are kept for a month, to answer questions about them. */
export const PURSE_KEPT_DAYS = 31

export interface Purse {
  id: string
  /** Null: an answer that the platform asks for by itself (Cowork's chat). */
  workspaceId: string | null
  userId: string | null
  work: SpendWork
  granted: number
  told: number
  /** Used in turns that go on: their reports take its place. */
  measured: number
  /** The most that was told and measured together. */
  most: number
  recorded: number
  gap: number
}

/** What a runner used and did not report yet. */
const outstanding = (p: Purse): number => Math.max(0, p.told + p.measured - p.recorded - p.gap)
/** What it may still use up. */
const unspent = (p: Purse): number => Math.max(0, p.granted - p.told - p.measured)

/**
 * What was used and never came as a report. A measure is not exact, so that a report that is a little lower than it is right; one that is lower by more than a
 * quarter is not (`MEASURE_OFF`), and then what was measured counts.
 */
export function neverReported(p: Purse): number {
  const reported = p.recorded + p.gap
  return p.most - reported > Math.max(GAP_NOTICED, p.most * MEASURE_OFF) ? p.most - reported : outstanding(p)
}

export interface SpendFor {
  /** Null: nobody; only the budgets of the organisation count. */
  userId: string | null
  work: SpendWork
}

export type Opened = { state: 'granted'; purseId: string | null } | { state: 'wait'; retryMs: number } | { state: 'ended'; end: BudgetEnd }

export interface BudgetServiceOptions {
  db: Db
  /** Whether the organisation has budgets in money (`cloud.person_budgets`). */
  on: (orgId: string) => boolean
  notifier: Notifier
  auditSink: AuditSink
  log: Logger
  metrics: UsageMetrics
  now: () => Date
}

export interface BudgetService {
  on(orgId: string): boolean
  /** The use from before the switch is there, so that this month counts whole. Before anything reads the sums. */
  ready(tx: OrgTx): Promise<void>
  /** The budget that is at its end for this work, or null: it may start. */
  endFor(tx: OrgTx, what: SpendFor): Promise<BudgetEnd | null>
  /** 402 `quota_exceeded` with `details.limitKey: 'budget'` when a budget is at its end. */
  requireRoom(tx: OrgTx, what: SpendFor): Promise<void>
  ask(tx: OrgTx, runner: { workspaceId: string; runnerInstanceId: string }, purses: readonly RunnerSpendPurse[]): Promise<{ version: number; purses: RunnerSpendAnswer[] }>
  /** `spend` of a heartbeat answer; null while the switch is off. */
  stateFor(tx: OrgTx): Promise<RunnerSpendState | null>
  /**
   * Holds what one answer can cost that the platform asks for by itself. `certain` is what it costs as soon as it is asked for; that counts when nobody
   * comes back to say what it really was. The purse is null while there is nothing to keep to.
   */
  open(tx: OrgTx, what: SpendFor, cost: { most: number; certain: number }): Promise<Opened>
  /** The answer is there and its use is recorded; `used` false: it never came, and what is certain counts. */
  close(tx: OrgTx, purseId: string, used: boolean): Promise<void>
  tell(tx: OrgTx, what: SpendFor): Promise<number>
  settle(): Promise<{ settled: number; gaps: number }>
}

/** The time zone of the organisation's days. */
export async function spendTimeZone(tx: OrgTx): Promise<string> {
  const [row] = await tx.named('spend.time_zone')<{ timeZone: string | null }>`select settings->>'timeZone' as "timeZone" from organizations where id = ${tx.orgId}`
  return row?.timeZone ?? 'UTC'
}

export async function readBudgets(tx: OrgTx): Promise<BudgetRow[]> {
  return tx.named('budgets.read')<BudgetRow>`
    select id::text as id, scope, user_id::text as "userId", work, period, amount_microusd::float8 as amount, warn_percent as "warnPercent", version, updated_at as "updatedAt"
    from spend_budgets where org_id = ${tx.orgId} order by scope, work, period, id`
}

/** The budgets that work of this person counts in, without the exceptions of others. */
async function readBudgetsOf(tx: OrgTx, userId: string | null): Promise<BudgetRow[]> {
  return tx.named('budgets.read_person')<BudgetRow>`
    select id::text as id, scope, user_id::text as "userId", work, period, amount_microusd::float8 as amount, warn_percent as "warnPercent", version, updated_at as "updatedAt"
    from spend_budgets where org_id = ${tx.orgId} and (user_id is null or user_id = ${userId}::uuid) order by scope, work, period, id`
}

async function openPurses(tx: OrgTx): Promise<Purse[]> {
  return tx.named('spend.purses_open')<Purse>`
    select id::text as id, workspace_id::text as "workspaceId", user_id::text as "userId", work, granted_microusd::float8 as granted, told_microusd::float8 as told, measured_microusd::float8 as measured, most_microusd::float8 as most,
      recorded_microusd::float8 as recorded, gap_microusd::float8 as gap
    from spend_purses where org_id = ${tx.orgId} and settled_at is null`
}

export const endOf = ({ budget, span }: Pick<Standing, 'budget' | 'span'>, timeZone: string): BudgetEnd => ({
  limitKey: 'budget',
  scope: budget.scope === 'organization' ? 'organization' : 'person',
  work: budget.work,
  period: budget.period,
  amountUsd: budget.scope === 'organization' ? null : toUsd(budget.amount),
  resetsAt: span.end.toISOString(),
  timeZone,
})

/** The 402 of a budget at its end. */
export const budgetError = (end: BudgetEnd): ApiError =>
  new ApiError('quota_exceeded', end.scope === 'organization' ? 'The budget of the organisation is used up for this period.' : 'Your budget is used up for this period.', { details: end })

const isUuid = (value: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

async function isHere(tx: OrgTx, userId: string): Promise<boolean> {
  const rows = await tx.named('spend.person_here')`
    select 1 from memberships where org_id = ${tx.orgId} and user_id = ${userId}
    union all select 1 from org_guests where org_id = ${tx.orgId} and user_id = ${userId} and ended_at is null limit 1`
  return rows.length > 0
}

/**
 * Whose budget work in a workspace counts in. A runner names the person who started the turn, a cloud run, whose requester answers for it, or an automation,
 * whose owner does; a workspace cannot
 * name somebody who has nothing to do with it. What names nobody, or somebody it cannot, counts for the owner of the workspace, so that no name is a way
 * around a budget. Somebody who left costs the organisation, and nobody else.
 */
export async function payerIn(tx: OrgTx, workspaceId: string, payer: string | null): Promise<string | null> {
  // The machine of a thread (MCH-1) works for the people of its workspace
  const [workspace] = await tx.named('spend.payer_workspace')<{ id: string; kind: string; ownerId: string }>`
    select home.id::text as id, home.kind, home.owner_user_id::text as "ownerId"
    from workspaces w join workspaces home on home.org_id = w.org_id and home.id = coalesce(w.thread_of, w.id)
    where w.org_id = ${tx.orgId} and w.id = ${workspaceId}`
  let named = payer
  if (payer?.startsWith('run:')) {
    const [run] = await tx.named('spend.payer_run')<{ userId: string | null }>`select requested_by::text as "userId" from work_item_runs where org_id = ${tx.orgId} and id = ${payer.slice('run:'.length)} and workspace_id = ${workspaceId}`
    // The platform itself knows who asked for it, also when they may not open the workspace any more
    if (run?.userId && (await isHere(tx, run.userId))) return run.userId
    named = run?.userId ?? null
  }
  if (payer?.startsWith('automation:')) {
    const id = payer.slice('automation:'.length)
    const [automation] = isUuid(id) ? await tx.named('spend.payer_automation')<{ userId: string | null }>`select run_as_user_id::text as "userId" from automations where org_id = ${tx.orgId} and id = ${id}` : []
    named = automation?.userId ?? null
  }
  const isOwn = workspace?.kind === 'interactive'
  if (named && isUuid(named)) {
    if (await (isOwn ? workspaceRoleFor(tx, workspace.id, named) : isHere(tx, named))) return named
    const [was] = await tx.named('spend.payer_left')`select 1 from spend_entries where org_id = ${tx.orgId} and user_id = ${named} limit 1`
    if (was && !(await isHere(tx, named))) return null
  }
  return isOwn && (await isHere(tx, workspace.ownerId)) ? workspace.ownerId : null
}

const WORK_OF_KIND: Readonly<Record<string, SpendWork>> = { specs_agent: 'specs', studio_agent: 'studio', review_agent: 'review', search_agent: 'scan' }

/** What kind of work it is. The workspaces of the platform's own agents do one kind each, whatever their runner calls it. */
export async function workIn(tx: OrgTx, workspaceId: string, said: SpendWork): Promise<SpendWork> {
  const [workspace] = await tx.named('spend.workspace_kind')<{ kind: string }>`select kind from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
  // The machine of a thread (MCH-1) does what the thread does, which can be an automation's
  if (workspace?.kind === 'thread' && said === 'chat') return 'thread'
  return (workspace && WORK_OF_KIND[workspace.kind]) ?? said
}

export function createBudgetService(o: BudgetServiceOptions): BudgetService {
  /** How the budgets that hold for this work stand. `without`: a purse whose own amounts the caller adds. */
  async function standingsFor(tx: OrgTx, rows: readonly BudgetRow[], what: SpendFor, purses: readonly Purse[], timeZone: string, now: Date): Promise<Standing[]> {
    const budgets = budgetsFor(rows, what.userId, what.work).filter((b): b is BudgetRow & { amount: number } => b.amount !== null)
    if (budgets.length === 0) return []
    const spans = new Map<string, Span>()
    const span = (period: BudgetRow['period']) => {
      const known = spans.get(period) ?? spanOf(period, now, timeZone)
      spans.set(period, known)
      return known
    }
    const asked: SumAsked[] = budgets.map((b) => ({ subject: b.scope === 'organization' ? ORG_SUBJECT : personSubject(what.userId!), work: b.work, ...span(b.period) }))
    const sums = await sumsOf(tx, asked)
    return budgets.map((budget, i) => {
      const counted = purses.filter((p) => (budget.scope === 'organization' || p.userId === what.userId) && (budget.work === 'all' || p.work === budget.work))
      return { budget, span: span(budget.period), used: sums[i]! + counted.reduce((n, p) => n + outstanding(p), 0), held: counted.reduce((n, p) => n + unspent(p), 0) }
    })
  }

  const copied = new Set<string>()
  async function ready(tx: OrgTx): Promise<void> {
    // Remembered only when an earlier transaction did it: this one may still be taken back
    if (!copied.has(tx.orgId) && o.on(tx.orgId) && (await ensureHistory(tx, o.now()))) copied.add(tx.orgId)
  }

  async function endFor(tx: OrgTx, what: SpendFor): Promise<BudgetEnd | null> {
    if (!o.on(tx.orgId)) return null
    const rows = await readBudgetsOf(tx, what.userId)
    if (rows.length === 0) return null
    await ready(tx)
    const timeZone = await spendTimeZone(tx)
    const by = endedOf(await standingsFor(tx, rows, what, await openPurses(tx), timeZone, o.now()))
    return by && endOf(by, timeZone)
  }

  /** Opens the purse, or finds it again: one that was settled because its runner was silent goes on when the runner is back. */
  async function purseOf(tx: OrgTx, runner: { workspaceId: string; runnerInstanceId: string }, asked: RunnerSpendPurse, open: Purse[], now: Date): Promise<Purse> {
    const known = open.find((p) => p.id === asked.id)
    if (known && known.workspaceId === runner.workspaceId) return known
    const [had] = known
      ? []
      : await tx.named('spend.purse_again')<Purse>`
          update spend_purses set settled_at = null, closed_at = null where org_id = ${tx.orgId} and id = ${asked.id} and workspace_id = ${runner.workspaceId}
          returning id::text as id, workspace_id::text as "workspaceId", user_id::text as "userId", work, granted_microusd::float8 as granted, told_microusd::float8 as told, measured_microusd::float8 as measured, most_microusd::float8 as most,
            recorded_microusd::float8 as recorded, gap_microusd::float8 as gap`
    if (had) {
      open.push(had)
      return had
    }
    const purse: Purse = { id: asked.id, workspaceId: runner.workspaceId, userId: await payerIn(tx, runner.workspaceId, asked.payer), work: await workIn(tx, runner.workspaceId, asked.work), granted: 0, told: 0, measured: 0, most: 0, recorded: 0, gap: 0 }
    const made = await tx.named('spend.purse_open')`
      insert into spend_purses (org_id, id, workspace_id, runner_instance_id, user_id, work, opened_at, seen_at)
      values (${tx.orgId}, ${purse.id}, ${purse.workspaceId}, ${runner.runnerInstanceId}, ${purse.userId}::uuid, ${purse.work}, ${now}, ${now}) on conflict (org_id, id) do nothing returning id`
    // Somebody else's purse: a runner sees its own only
    if (made.length === 0) throw new ApiError('not_found')
    open.push(purse)
    return purse
  }

  async function ask(tx: OrgTx, runner: { workspaceId: string; runnerInstanceId: string }, asks: readonly RunnerSpendPurse[]): Promise<{ version: number; purses: RunnerSpendAnswer[] }> {
    const now = o.now()
    await ready(tx)
    await lockSpend(tx)
    const version = await budgetsVersion(tx)
    const rows = o.on(tx.orgId) ? await readBudgets(tx) : []
    const timeZone = await spendTimeZone(tx)
    const open = await openPurses(tx)
    const answers: RunnerSpendAnswer[] = []
    for (const asked of asks) {
      const purse = await purseOf(tx, runner, asked, open, now)
      // What was told once is used: a smaller number later is a mistake, or somebody's hand
      purse.told = Math.max(purse.told, asked.usedMicrousd)
      purse.measured = asked.measuredMicrousd ?? 0
      purse.most = Math.max(purse.most, purse.told + purse.measured)
      const held = asked.done ? 0 : asked.heldMicrousd
      purse.granted = purse.told + purse.measured + held
      let answer: Pick<RunnerSpendAnswer, 'state' | 'retryMs' | 'end'> = { state: 'granted' }
      if (!asked.done) {
        const standings = await standingsFor(tx, rows, purse, open, timeZone, now)
        const decision = decide(standings, asked.needMicrousd)
        if (decision.state === 'granted') {
          if (asked.needMicrousd > 0) purse.granted += asked.needMicrousd + decision.extra
        } else if (decision.state === 'wait') answer = { state: 'wait', retryMs: WAIT_MS }
        else answer = { state: 'ended', end: endOf(decision.by, timeZone) }
        o.metrics.budgetAsks.inc({ state: answer.state })
      }
      await tx.named('spend.purse_keep')`
        update spend_purses set told_microusd = ${purse.told}, measured_microusd = ${purse.measured}, most_microusd = ${purse.most}, granted_microusd = ${purse.granted}, seen_at = ${now}, runner_instance_id = ${runner.runnerInstanceId}, closed_at = ${asked.done ? now : null},
          ended_at = ${answer.state === 'ended' ? now : null}::timestamptz
        where org_id = ${tx.orgId} and id = ${purse.id}`
      answers.push({ id: purse.id, grantedMicrousd: purse.granted, ...answer })
    }
    return { version, purses: answers }
  }

  async function open(tx: OrgTx, what: SpendFor, cost: { most: number; certain: number }): Promise<Opened> {
    if (!o.on(tx.orgId)) return { state: 'granted', purseId: null }
    const rows = await readBudgetsOf(tx, what.userId)
    if (rows.length === 0) return { state: 'granted', purseId: null }
    await ready(tx)
    await lockSpend(tx)
    const now = o.now()
    const timeZone = await spendTimeZone(tx)
    const decision = decide(await standingsFor(tx, await readBudgetsOf(tx, what.userId), what, await openPurses(tx), timeZone, now), cost.most)
    if (decision.state === 'wait') return { state: 'wait', retryMs: WAIT_MS }
    if (decision.state === 'ended') return { state: 'ended', end: endOf(decision.by, timeZone) }
    const purseId = Bun.randomUUIDv7()
    await tx.named('spend.purse_answer')`
      insert into spend_purses (org_id, id, user_id, work, granted_microusd, told_microusd, opened_at, seen_at)
      values (${tx.orgId}, ${purseId}, ${what.userId}::uuid, ${what.work}, ${Math.max(cost.most, cost.certain)}, ${cost.certain}, ${now}, ${now})`
    return { state: 'granted', purseId }
  }

  async function tell(tx: OrgTx, what: SpendFor): Promise<number> {
    if (!o.on(tx.orgId)) return 0
    const rows = await readBudgetsOf(tx, what.userId)
    if (rows.length === 0) return 0
    const now = o.now()
    const timeZone = await spendTimeZone(tx)
    let told = 0
    for (const { budget, span, used } of await standingsFor(tx, rows, what, await openPurses(tx), timeZone, now)) {
      const state = stateOf(used, budget.amount, budget.warnPercent)
      if (state === 'ok') continue
      const isOrg = budget.scope === 'organization'
      const subject = isOrg ? ORG_SUBJECT : personSubject(what.userId!)
      const mark = state === 'ended' ? 'end' : 'warning'
      const isNew = await tx.named('budgets.notice')`
        insert into spend_notices (org_id, budget_id, subject, period_start, mark, sent_at) values (${tx.orgId}, ${budget.id}, ${subject}, ${span.start}, ${mark}, ${now})
        on conflict do nothing returning mark`
      if (isNew.length === 0) continue
      // The end says it all: a warning of the same period does not come after it
      if (mark === 'end') {
        await tx.named('budgets.notice_warned')`
          insert into spend_notices (org_id, budget_id, subject, period_start, mark, sent_at) values (${tx.orgId}, ${budget.id}, ${subject}, ${span.start}, 'warning', ${now}) on conflict do nothing`
      }
      const recipients = isOrg
        ? (await tx.named('budgets.admins')<{ id: string }>`select user_id::text as id from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin')`).map((r) => r.id)
        : [what.userId!]
      if (recipients.length === 0) continue
      await o.notifier.notify(tx, {
        type: isOrg ? 'budget.organization' : 'budget.person',
        orgId: tx.orgId,
        recipients,
        payload: {
          mark,
          work: budget.work,
          period: budget.period,
          amountUsd: toUsd(budget.amount),
          percent: budget.amount === 0 ? 100 : Math.min(100_000, Math.floor((used * 100) / budget.amount)),
          resetsAt: span.end.toISOString(),
          timeZone,
        },
        dedupeKey: `budget:${budget.id}:${budget.version}:${subject}:${span.start.toISOString()}:${mark}`,
      })
      told += 1
    }
    return told
  }

  async function settleOne(tx: OrgTx, id: string, now: Date): Promise<number | null> {
    await lockSpend(tx)
    // Asked again: a runner may have come back since the list was read
    const [purse] = await tx.named('spend.purse_due')<Purse & { at: Date }>`
      select id::text as id, workspace_id::text as "workspaceId", user_id::text as "userId", work, granted_microusd::float8 as granted, told_microusd::float8 as told, measured_microusd::float8 as measured, most_microusd::float8 as most,
        recorded_microusd::float8 as recorded, gap_microusd::float8 as gap, seen_at as at
      from spend_purses where org_id = ${tx.orgId} and id = ${id} and settled_at is null
        and (closed_at <= ${new Date(now.getTime() - LAST_REPORTS_MS)} or seen_at <= ${new Date(now.getTime() - SILENT_MS)})`
    if (!purse) return null
    const gap = neverReported(purse)
    if (gap > 0) await recordGap(tx, purse, gap)
    await tx.named('spend.purse_settled')`
      update spend_purses set settled_at = ${now}, closed_at = coalesce(closed_at, ${now}), granted_microusd = told_microusd, measured_microusd = 0 where org_id = ${tx.orgId} and id = ${id}`
    if (gap >= GAP_NOTICED) {
      o.metrics.budgetGaps.inc()
      o.log.warn('Money was used and never reported; it counts as spent', { event: 'spend_gap', org_id: tx.orgId, workspace_id: purse.workspaceId, microusd: gap })
      await o.auditSink.record(
        {
          action: 'budgets.use_not_reported',
          orgId: tx.orgId,
          actor: { type: 'system', id: null },
          target: { type: 'organization', id: tx.orgId },
          outcome: 'success',
          details: { amount_usd: toUsd(gap), work: purse.work, ...(purse.workspaceId ? { workspace_id: purse.workspaceId } : {}), ...(purse.userId ? { user_id: purse.userId } : {}) },
        },
        tx,
      )
    }
    if (gap > 0) await tell(tx, purse)
    return gap
  }

  return {
    on: o.on,
    ready,
    endFor,
    async requireRoom(tx, what) {
      const end = await endFor(tx, what)
      if (!end) return
      o.metrics.quotaRefusals.inc({ limit: 'budget' })
      o.log.info('A budget is at its end: nothing starts', { event: 'budget_refused', org_id: tx.orgId, scope: end.scope, work: what.work, period: end.period })
      throw budgetError(end)
    },
    ask,
    open,
    async close(tx, purseId, used) {
      const now = o.now()
      if (used) {
        await tx.named('spend.purse_answered')`
          update spend_purses set told_microusd = recorded_microusd, granted_microusd = recorded_microusd, closed_at = ${now}, settled_at = ${now}
          where org_id = ${tx.orgId} and id = ${purseId} and settled_at is null`
      } else {
        await tx.named('spend.purse_unanswered')`
          update spend_purses set granted_microusd = told_microusd, closed_at = ${now} where org_id = ${tx.orgId} and id = ${purseId} and settled_at is null`
      }
    },
    async stateFor(tx) {
      if (!o.on(tx.orgId)) return null
      const [row] = await tx.named('budgets.any')<{ any: boolean }>`select exists (select 1 from spend_budgets where org_id = ${tx.orgId}) as any`
      return { budgets: row!.any, version: await budgetsVersion(tx) }
    },
    tell,
    async settle() {
      const now = o.now()
      const due = await o.db.system('usage.meter', (tx) =>
        tx.named('spend.purses_due')<{ orgId: string; id: string }>`
          select org_id::text as "orgId", id::text as id from spend_purses where settled_at is null
            and (closed_at <= ${new Date(now.getTime() - LAST_REPORTS_MS)} or seen_at <= ${new Date(now.getTime() - SILENT_MS)})
          order by seen_at limit 5000`,
      )
      const out = { settled: 0, gaps: 0 }
      for (const { orgId, id } of due) {
        const gap = await o.db.withOrg(orgId, (tx) => settleOne(tx, id, now), { name: 'spend.settle' })
        if (gap === null) continue
        out.settled += 1
        if (gap >= GAP_NOTICED) out.gaps += 1
      }
      return out
    },
  }
}
