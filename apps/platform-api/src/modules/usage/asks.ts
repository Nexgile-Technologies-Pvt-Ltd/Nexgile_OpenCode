/**
 * Asking for more of a budget (CTL-2, docs/cloud/budgets.md, "Asking for more"): who asks, who is asked, and what is said.
 *
 * - A request goes to whoever looks after the budget of the group. Everybody who may manage budgets may answer it too, and is told when there is nobody else, when
 *   that person is away, or when they did not answer for a day (or for half of the time that is left, when that is shorter).
 * - Nobody answers their own request, whatever roles they have. Of two who answer at once the second one reads what the first one said.
 * - A yes adds to the budget until the end of a day, at most until its period is over, so that a yes for July says nothing about August. It counts at once:
 *   runners ask again, and what waits goes on.
 * - The organisation may let everybody have an amount once a week without asking: for their own budget only, and not where it is set to nothing.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { BUDGET_ASK_LIMITS as L, BUDGET_RAISE_USD, type AnswerAskBody, type AskForMoreBody, type BudgetAsk, type BudgetAskList, type BudgetAskScope, type BudgetAskState, type BudgetAskToAnswer, type BudgetPeriod, type BudgetRule, type BudgetWork, type OwnAsks } from '@nexgile/platform-client'
import type { z } from 'zod'
import { peopleWho } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { decodeCursor, encodeCursor } from '../orgs/store.ts'
import { ownBudgets, stateOf, subjectScope, toMicro, toUsd, type BudgetRow } from './budget-rules.ts'
import { inWork, onTheWay, rulesChanged, sum, type OnTheWay } from './budget-store.ts'
import { isSubjectOf, readBudgets, rulesWith, spendTimeZone, subjectOf, type Rules } from './budgets.ts'
import { dayText, localDayOf, parseDay, spanOf, startOfDay } from './local-days.ts'
import { lockSpend, sumsOf } from './spend.ts'

const DAY_MS = 86_400_000
/** Whoever was asked first has this long before everybody who may decide is told. */
export const FIRST_ALONE_MS = DAY_MS
/** How long an answered request is shown. */
const SHOWN_DAYS = 30
/** The same request sent twice within this time is one: a press that came twice. */
const SAME_MS = 10_000

export interface AskEnv {
  now: Date
  notifier: Notifier
}

/** Whoever answers: `manages`: they may manage budgets. */
export interface Answerer {
  userId: string
  manages: boolean
}

interface Row {
  id: string
  userId: string
  name: string
  scope: BudgetAskScope
  groupId: string | null
  groupName: string | null
  budgetId: string | null
  work: BudgetWork
  period: BudgetPeriod
  amount: number
  untilAt: Date
  reason: string
  state: BudgetAskState
  granted: number | null
  byRule: boolean
  firstId: string | null
  firstName: string | null
  toldAllAt: Date | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  createdAt: Date
  /** The one who looks after the budget now. */
  ownerId: string | null
}

/** The name of a row of `users`, or the address of somebody without one. */
const nameOf = (tx: OrgTx, users: SqlFragment): SqlFragment => tx.fragment`left(coalesce(nullif(${users}.display_name, ''), ${users}.primary_email, ''), 200)`

const columns = (tx: OrgTx) => tx.fragment`
  r.id::text as id, r.user_id::text as "userId", ${nameOf(tx, tx.fragment`u`)} as name, r.scope, r.group_id::text as "groupId", left(coalesce(g.name::text, d.display_name::text, n.name), 256) as "groupName", r.budget_id::text as "budgetId",
  r.work, r.period, r.amount_microusd::float8 as amount, r.until_at as "untilAt", r.reason, r.state, r.granted_microusd::float8 as granted, r.by_rule as "byRule",
  r.first_user_id::text as "firstId", ${nameOf(tx, tx.fragment`f`)} as "firstName", r.told_all_at as "toldAllAt", r.decided_by::text as "decidedBy", ${nameOf(tx, tx.fragment`a`)} as "decidedByName", r.decided_at as "decidedAt",
  r.created_at as "createdAt", b.owner_user_id::text as "ownerId"`
/** Requests of people who are here. */
const from = (tx: OrgTx) => tx.fragment`
  spend_requests r join users u on u.id = r.user_id left join users f on f.id = r.first_user_id left join users a on a.id = r.decided_by
    left join org_groups g on g.org_id = r.org_id and g.id = r.group_id left join org_directory_groups d on d.org_id = r.org_id and d.id = r.group_id left join spend_groups n on n.org_id = r.org_id and n.id = r.group_id
    left join spend_group_budgets b on b.org_id = r.org_id and b.id = r.budget_id
  where r.org_id = ${tx.orgId} and (exists (select 1 from memberships m where m.org_id = r.org_id and m.user_id = r.user_id)
    or exists (select 1 from org_guests og where og.org_id = r.org_id and og.user_id = r.user_id and og.ended_at is null))`

function askJson(r: Row, timeZone: string, now: Date): BudgetAsk {
  return {
    id: r.id,
    user: { id: r.userId, name: r.name },
    scope: r.scope,
    group: r.groupId ? { id: r.groupId, name: r.groupName ?? '' } : null,
    work: r.work,
    period: r.period,
    amountUsd: toUsd(r.amount),
    untilDay: dayText(localDayOf(new Date(r.untilAt.getTime() - 1), timeZone)),
    until: r.untilAt.toISOString(),
    reason: r.reason,
    state: r.state,
    grantedUsd: r.granted === null ? null : toUsd(r.granted),
    byRule: r.byRule,
    answeredBy: r.decidedBy && r.state !== 'withdrawn' ? { id: r.decidedBy, name: r.decidedByName ?? '' } : null,
    answeredAt: r.decidedAt?.toISOString() ?? null,
    isOver: r.untilAt <= now,
    createdAt: r.createdAt.toISOString(),
  }
}

/** What holds for people now, read once for several of them. */
interface Held {
  rules: Rules
  ways: readonly OnTheWay[]
  timeZone: string
  now: Date
}
async function heldNow(tx: OrgTx, now: Date): Promise<Held> {
  return { rules: await rulesWith(tx, await readBudgets(tx), now), ways: await onTheWay(tx), timeZone: await spendTimeZone(tx), now }
}
const budgetsOf = async ({ rules }: Held, userId: string): Promise<BudgetRow[]> => ownBudgets(rules.rows, userId, { groups: rules.groups, raises: rules.raises, place: await rules.placeOf(userId) })

interface About {
  scope: BudgetAskScope
  groupId?: string | null | undefined
  work: BudgetWork
  period: BudgetPeriod
}
const isAbout = (b: BudgetRow, a: About): b is BudgetRow & { amount: number } => b.amount !== null && subjectScope(b) === a.scope && b.work === a.work && b.period === a.period && (a.scope !== 'group' || b.group?.id === a.groupId)

/** What was used of these budgets of people, each in the period that goes on. */
async function usedOf(tx: OrgTx, held: Held, budgets: ReadonlyArray<{ budget: BudgetRow; userId: string }>): Promise<number[]> {
  const sums = await sumsOf(tx, budgets.map(({ budget, userId }) => ({ subject: subjectOf(budget, userId), work: budget.work, ...spanOf(budget.period, held.now, held.timeZone) })))
  return budgets.map(({ budget, userId }, i) => sums[i]! + sum(held.ways.filter((w) => isSubjectOf(budget, w, userId) && inWork(budget.work, w.work))))
}

/** Whether somebody named a deputy for everything they do, for now: then they are away. */
async function isAway(tx: OrgTx, userId: string, now: Date): Promise<boolean> {
  const rows = await tx.named('budgets.first_is_away')`
    select 1 from person_deputies where org_id = ${tx.orgId} and user_id = ${userId} and starts_at <= ${now} and ends_at > ${now} and project_ids is null limit 1`
  return rows.length > 0
}

/** Whoever is asked first: the one who looks after the group's budget, unless they ask themselves or are away. Else everybody who may manage budgets. */
async function askedFirst(tx: OrgTx, budget: BudgetRow, askerId: string, now: Date): Promise<{ first: string | null; all: string[] }> {
  const ownerId = budget.group?.ownerId ?? null
  const all = (await peopleWho(tx, 'budget.manage')).filter((id) => id !== askerId)
  const first = ownerId !== null && ownerId !== askerId && !(await isAway(tx, ownerId, now)) ? ownerId : null
  return { first, all }
}

export async function readRule(tx: OrgTx): Promise<BudgetRule> {
  const [row] = await tx.named('budgets.rule')<{ on: boolean; amount: number }>`select raise_on as on, raise_microusd::float8 as amount from spend_orgs where org_id = ${tx.orgId}`
  return { on: row?.on ?? false, amountUsd: row ? toUsd(row.amount) : BUDGET_RAISE_USD }
}

export async function setRule(tx: OrgTx, to: { on: boolean; amountUsd?: number | undefined }): Promise<{ was: BudgetRule; is: BudgetRule }> {
  await lockSpend(tx)
  const was = await readRule(tx)
  const amount = toMicro(to.amountUsd ?? was.amountUsd)
  await tx.named('budgets.rule_set')`
    insert into spend_orgs (org_id, version, raise_on, raise_microusd) values (${tx.orgId}, 1, ${to.on}, ${amount})
    on conflict (org_id) do update set raise_on = excluded.raise_on, raise_microusd = excluded.raise_microusd`
  return { was, is: await readRule(tx) }
}

/** What the person gets of their own budgets at once this week; null: nothing. */
async function atOnce(tx: OrgTx, userId: string, held: Held): Promise<number | null> {
  const rule = await readRule(tx)
  if (!rule.on) return null
  const [had] = await tx.named('budgets.rule_used')`
    select 1 from spend_requests where org_id = ${tx.orgId} and user_id = ${userId} and by_rule and created_at >= ${spanOf('week', held.now, held.timeZone).start} limit 1`
  return had ? null : toMicro(rule.amountUsd)
}
/** A budget that somebody set to nothing says no, and no rule says otherwise. */
const ruleFits = (budget: BudgetRow): boolean => subjectScope(budget) === 'person' && (budget.amount ?? 0) - (budget.raised ?? 0) > 0

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}): ApiError => new ApiError('conflict', message, { details: { reason, ...more } })
const noBudget = (): ApiError => conflict('no_such_budget', 'There is no such budget any more, so there is nothing to raise.')

export async function ownAsks(tx: OrgTx, userId: string, now: Date): Promise<OwnAsks> {
  const held = await heldNow(tx, now)
  const { timeZone } = held
  const mine = (await budgetsOf(held, userId)).filter((b): b is BudgetRow & { amount: number } => b.amount !== null)
  const used = await usedOf(tx, held, mine.map((budget) => ({ budget, userId })))
  const free = await atOnce(tx, userId, held)
  const rows = await tx.named('budgets.asks_mine')<Row>`
    select ${columns(tx)} from ${from(tx)} and r.user_id = ${userId} and r.created_at > ${new Date(now.getTime() - SHOWN_DAYS * DAY_MS)} order by r.created_at desc, r.id desc limit ${L.mine}`
  const who = new Map<string, { first: string | null; all: string[] }>()
  for (const b of mine) who.set(b.id, await askedFirst(tx, b, userId, now))
  const ids = [...new Set([...who.values()].flatMap(({ first, all }) => (first ? [first] : all.slice(0, L.names))))]
  const names = new Map(
    ids.length === 0 ? [] : (await tx.named('budgets.asks_names')<{ id: string; name: string }>`select u.id::text as id, ${nameOf(tx, tx.fragment`u`)} as name from users u where u.id = any(${`{${ids.join(',')}}`}::uuid[])`).map((r) => [r.id, r.name]),
  )
  return {
    budgets: mine.map((b, i) => {
      const span = spanOf(b.period, now, timeZone)
      const { first, all } = who.get(b.id)!
      const scope = subjectScope(b)
      const once = ruleFits(b) ? free : null
      const waiting = rows.find((r) => r.state === 'waiting' && r.untilAt > now && isAbout(b, r))
      return {
        scope,
        group: b.group ? { id: b.group.id, name: b.group.name } : null,
        work: b.work,
        period: b.period,
        budgetId: b.id,
        amountUsd: scope === 'organization' ? null : toUsd(b.amount),
        state: hideWarning(scope, stateOf(used[i]!, b.amount, b.warnPercent)),
        lastDay: dayText(localDayOf(new Date(span.end.getTime() - 1), timeZone)),
        resetsAt: span.end.toISOString(),
        decides: (first ? [first] : all.slice(0, L.names)).map((id) => names.get(id) ?? ''),
        canAsk: first !== null || all.length > 0 || once !== null,
        atOnceUsd: once === null ? null : toUsd(once),
        waiting: waiting?.id ?? null,
      }
    }),
    asks: rows.map((r) => askJson(r, timeZone, now)),
    today: dayText(localDayOf(now, timeZone)),
    timeZone,
  }
}
/** That the organisation comes near its end is for those who may see its use. */
const hideWarning = (scope: BudgetAskScope, state: ReturnType<typeof stateOf>): ReturnType<typeof stateOf> => (scope === 'organization' && state === 'warned' ? 'ok' : state)

async function read(tx: OrgTx, id: string): Promise<Row | null> {
  const [row] = await tx.named('budgets.request')<Row>`select ${columns(tx)} from ${from(tx)} and r.id = ${id}`
  return row ?? null
}

/** Asks for more. `granted`: the rule said yes at once. */
export async function ask(env: AskEnv, tx: OrgTx, userId: string, body: z.output<typeof AskForMoreBody>): Promise<{ ask: BudgetAsk; isNew: boolean }> {
  const { now } = env
  await lockSpend(tx)
  const held = await heldNow(tx, now)
  const { timeZone } = held
  const budget = (await budgetsOf(held, userId)).find((b) => isAbout(b, body))
  if (!budget) throw noBudget()
  const span = spanOf(budget.period, now, timeZone)
  const refuse = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: 'body.untilDay', message }] })
  if (body.untilDay < dayText(localDayOf(now, timeZone))) throw refuse('is over already')
  // Noon is in the day itself, wherever the clocks change
  const until = spanOf('day', new Date(startOfDay(parseDay(body.untilDay), timeZone).getTime() + DAY_MS / 2), timeZone).end
  if (until > span.end) throw refuse(`is after the end of the budget's ${budget.period}: a new one begins then`)
  const amount = toMicro(body.amountUsd)
  const [before] = await tx.named('budgets.ask_before')<{ id: string; state: BudgetAskState; same: boolean }>`
    select id::text as id, state, amount_microusd = ${amount} and until_at = ${until} and reason = ${body.reason} and created_at > ${new Date(now.getTime() - SAME_MS)} as same from spend_requests
    where org_id = ${tx.orgId} and user_id = ${userId} and scope = ${body.scope} and group_id is not distinct from ${body.groupId ?? null}::uuid and work = ${body.work} and period = ${body.period}
      and until_at > ${now} and (state = 'waiting' or created_at > ${new Date(now.getTime() - SAME_MS)})
    order by (state = 'waiting') desc, created_at desc limit 1`
  if (before?.same) return { ask: askJson((await read(tx, before.id))!, timeZone, now), isNew: false }
  if (before?.state === 'waiting') throw conflict('asked_already', 'You asked for more of this budget already, and nobody has answered yet.', { requestId: before.id })
  const free = ruleFits(budget) ? await atOnce(tx, userId, held) : null
  const byRule = free !== null && amount <= free
  const { first, all } = await askedFirst(tx, budget, userId, now)
  if (!byRule && first === null && all.length === 0) throw conflict('nobody_decides', 'There is nobody but you who may decide about this budget.')
  const id = Bun.randomUUIDv7()
  const tellAll = new Date(now.getTime() + Math.min(FIRST_ALONE_MS, (until.getTime() - now.getTime()) / 2))
  await tx.named('budgets.ask')`
    insert into spend_requests (org_id, id, user_id, scope, group_id, budget_id, work, period, period_start, period_end, amount_microusd, until_at, reason, state, granted_microusd, by_rule, first_user_id, tell_all_at,
      told_all_at, decided_at, created_at)
    values (${tx.orgId}, ${id}, ${userId}, ${body.scope}, ${body.groupId ?? null}::uuid, ${budget.group ? budget.id : null}::uuid, ${body.work}, ${body.period}, ${span.start}, ${span.end}, ${amount}, ${until}, ${body.reason},
      ${byRule ? 'granted' : 'waiting'}, ${byRule ? amount : null}::bigint, ${byRule}, ${byRule ? null : first}::uuid, ${byRule || first === null ? null : tellAll}::timestamptz,
      ${byRule || first !== null ? null : now}::timestamptz, ${byRule ? now : null}::timestamptz, ${now})`
  const row = (await read(tx, id))!
  if (byRule) await raised(tx, budget, userId)
  else await tellDeciders(env, tx, row, first === null ? all : [first], timeZone, false)
  return { ask: askJson(row, timeZone, now), isNew: true }
}

/** More money: runners hear of it, and the budget may warn, and end, again. */
async function raised(tx: OrgTx, budget: BudgetRow, userId: string): Promise<void> {
  const table = budget.group ? tx.fragment`spend_group_notices` : tx.fragment`spend_notices`
  await tx.named('budgets.raise_notices')`delete from ${table} where org_id = ${tx.orgId} and budget_id = ${budget.id} and subject = ${subjectOf(budget, userId)}`
  await rulesChanged(tx)
}

async function tellDeciders({ notifier }: AskEnv, tx: OrgTx, r: Row, recipients: readonly string[], timeZone: string, isLate: boolean): Promise<void> {
  if (recipients.length === 0) return
  await notifier.notify(tx, {
    type: 'budget.request',
    orgId: tx.orgId,
    recipients: [...recipients],
    payload: { requestId: r.id, name: r.name, ...aboutOf(r), amountUsd: toUsd(r.amount), until: r.untilAt.toISOString(), timeZone, isLate },
    dedupeKey: `budget-request:${r.id}:${isLate ? 'late' : 'first'}`,
  })
}
const aboutOf = (r: Row) => ({ scope: r.scope, group: r.groupName, work: r.work, period: r.period })

/** Whether somebody may answer, whoever asked. */
const answers = (me: Answerer, r: Pick<Row, 'ownerId'>): boolean => me.manages || (r.ownerId !== null && r.ownerId === me.userId)

/** With how the budgets stand now. */
async function toAnswer(tx: OrgTx, rows: readonly Row[], me: Answerer, now: Date): Promise<BudgetAskToAnswer[]> {
  if (rows.length === 0) return []
  const held = await heldNow(tx, now)
  await held.rules.readPlaces(rows.flatMap((r) => (r.untilAt > now ? [r.userId] : [])))
  const budgets = await Promise.all(rows.map(async (r) => (r.untilAt > now ? ((await budgetsOf(held, r.userId)).find((b) => isAbout(b, r)) ?? null) : null)))
  const asked = rows.flatMap((r, i) => (budgets[i] ? [{ budget: budgets[i], userId: r.userId, id: r.id }] : []))
  const used = new Map((await usedOf(tx, held, asked)).map((n, i) => [asked[i]!.id, n]))
  return rows.map((r, i) => {
    const b = budgets[i]
    return {
      ...askJson(r, held.timeZone, now),
      budget: b
        ? {
            amountUsd: toUsd(b.amount!),
            raisedUsd: toUsd(b.raised ?? 0),
            usedUsd: toUsd(used.get(r.id)!),
            state: stateOf(used.get(r.id)!, b.amount, b.warnPercent),
            resetsAt: spanOf(b.period, now, held.timeZone).end.toISOString(),
          }
        : null,
      first: r.firstId && r.toldAllAt === null ? { id: r.firstId, name: r.firstName ?? '' } : null,
      mayAnswer: r.userId !== me.userId,
    }
  })
}

const mayRead = (tx: OrgTx, me: Answerer) => tx.fragment`(${me.manages} or b.owner_user_id = ${me.userId}::uuid)`
const waits = (tx: OrgTx, now: Date) => tx.fragment`(r.state = 'waiting' and r.until_at > ${now})`

export async function listRequests(tx: OrgTx, me: Answerer, now: Date, page: { q?: string | undefined; cursor?: string | undefined }): Promise<BudgetAskList> {
  const like = page.q?.trim() ? `%${page.q.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null
  const after = decodeCursor(page.cursor)
  // One number to go by: what waits, the oldest first, and behind all of it what does not, the newest first
  const rows = await tx.named('budgets.requests')<Row & { us: string }>`
    select * from (
      select ${columns(tx)}, (case when ${waits(tx, now)} then extract(epoch from r.created_at) * 1000000
        else 8000000000000000 - extract(epoch from coalesce(r.decided_at, r.until_at)) * 1000000 end)::bigint::text as us
      from ${from(tx)} and ${mayRead(tx, me)} and r.state <> 'withdrawn' and (${waits(tx, now)} or coalesce(r.decided_at, r.until_at) > ${new Date(now.getTime() - SHOWN_DAYS * DAY_MS)})
        and (${like}::text is null or lower(concat_ws(chr(10), u.display_name, u.primary_email, r.reason, coalesce(g.name::text, d.display_name::text, n.name))) like ${like})
    ) x where ${after?.us ?? null}::bigint is null or (us::bigint, id::uuid) > (${after?.us ?? null}::bigint, ${after?.id ?? null}::uuid)
    order by us::bigint, id::uuid limit ${L.page + 1}`
  const shown = rows.slice(0, L.page)
  const last = shown.at(-1)
  const { waiting } = await waitingFor(tx, me, now)
  return { items: await toAnswer(tx, shown, me, now), nextCursor: rows.length > L.page && last ? encodeCursor(last.us, last.id) : null, waiting, timeZone: await spendTimeZone(tx) }
}

/** How many requests somebody may answer now, and the one that has waited longest. `onlyTold`: without those that somebody else was asked about first, and has time for. */
export async function waitingFor(tx: OrgTx, me: Answerer, now: Date, onlyTold = false): Promise<{ waiting: number; first: { name: string; amountUsd: number; at: Date } | null }> {
  const [row] = await tx.named('budgets.requests_waiting')<{ waiting: number; name: string; amount: number; at: Date }>`
    select count(*) over ()::int as waiting, ${nameOf(tx, tx.fragment`u`)} as name, r.amount_microusd::float8 as amount, r.created_at as at
    from ${from(tx)} and ${mayRead(tx, me)} and ${waits(tx, now)} and r.user_id <> ${me.userId} and (${!onlyTold} or r.told_all_at is not null or b.owner_user_id = ${me.userId}::uuid)
    order by r.created_at, r.id limit 1`
  return row ? { waiting: row.waiting, first: { name: row.name, amountUsd: toUsd(row.amount), at: row.at } } : { waiting: 0, first: null }
}

export interface Answered {
  request: BudgetAskToAnswer
  row: Pick<Row, 'id' | 'userId' | 'scope' | 'groupId' | 'work' | 'period' | 'amount'>
}

/** Yes, less, or no. Whoever is second reads what was said. */
export async function answer(env: AskEnv, tx: OrgTx, me: Answerer, id: string, body: z.output<typeof AnswerAskBody>): Promise<Answered> {
  const { now } = env
  await lockSpend(tx)
  await tx.named('budgets.request_hold')`select 1 from spend_requests where org_id = ${tx.orgId} and id = ${id} for update`
  const row = await read(tx, id)
  if (!row || !answers(me, row)) throw new ApiError('not_found')
  if (row.userId === me.userId) throw new ApiError('forbidden', 'You asked for this yourself, so somebody else decides.', { details: { reason: 'own_request' } })
  if (row.state !== 'waiting') throw conflict('answered_already', 'Somebody has answered this already.', { request: (await toAnswer(tx, [row], me, now))[0] })
  if (row.untilAt <= now) throw conflict('over', 'The time that this was asked for is over.')
  const granted = body.answer === 'yes' ? toMicro(body.amountUsd) : null
  if (granted !== null) {
    if (granted > row.amount) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.amountUsd', message: 'is more than was asked for' }] })
    const budget = (await budgetsOf(await heldNow(tx, now), row.userId)).find((b) => isAbout(b, row))
    if (!budget) throw noBudget()
    await decide(tx, id, 'granted', granted, me.userId, now)
    await raised(tx, budget, row.userId)
  } else await decide(tx, id, 'refused', null, me.userId, now)
  await env.notifier.notify(tx, {
    type: 'budget.request_answered',
    orgId: tx.orgId,
    recipients: [row.userId],
    payload: {
      requestId: id,
      ...aboutOf(row),
      answer: granted === null ? 'no' : granted < row.amount ? 'less' : 'yes',
      askedUsd: toUsd(row.amount),
      grantedUsd: granted === null ? null : toUsd(granted),
      until: row.untilAt.toISOString(),
      timeZone: await spendTimeZone(tx),
    },
    dedupeKey: `budget-request:${id}:answered`,
  })
  return { request: (await toAnswer(tx, [(await read(tx, id))!], me, now))[0]!, row }
}

async function decide(tx: OrgTx, id: string, state: BudgetAskState, granted: number | null, by: string, now: Date): Promise<void> {
  await tx.named('budgets.request_decide')`
    update spend_requests set state = ${state}, granted_microusd = ${granted}::bigint, decided_by = ${by}, decided_at = ${now} where org_id = ${tx.orgId} and id = ${id}`
}

/** Takes one's own request back while nobody has answered. */
export async function takeBack(tx: OrgTx, userId: string, id: string, now: Date): Promise<Pick<Row, 'scope' | 'groupId' | 'work' | 'period' | 'amount'>> {
  await tx.named('budgets.request_hold')`select 1 from spend_requests where org_id = ${tx.orgId} and id = ${id} for update`
  const row = await read(tx, id)
  if (!row || row.userId !== userId) throw new ApiError('not_found')
  if (row.state !== 'waiting') throw conflict('answered_already', 'Somebody has answered this already.')
  await decide(tx, id, 'withdrawn', null, userId, now)
  return row
}

/** Once a minute: who was asked first and did not answer has company now, and what was given for a while and is over does not hold any more. */
export async function lookAfterAsks(env: AskEnv, tx: OrgTx): Promise<{ told: number; over: number }> {
  const { now } = env
  const due = await tx.named('budgets.requests_late')<Row>`
    select ${columns(tx)} from ${from(tx)} and ${waits(tx, now)} and r.told_all_at is null and (r.tell_all_at <= ${now} or b.owner_user_id is distinct from r.first_user_id)
    order by r.created_at for update of r skip locked`
  const timeZone = await spendTimeZone(tx)
  if (due.length > 0) {
    const all = await peopleWho(tx, 'budget.manage')
    for (const r of due) {
      await tx.named('budgets.requests_told')`update spend_requests set told_all_at = ${now} where org_id = ${tx.orgId} and id = ${r.id}`
      await tellDeciders(env, tx, r, [...new Set([...all, ...(r.ownerId ? [r.ownerId] : [])])].filter((id) => id !== r.userId && id !== r.firstId), timeZone, true)
    }
  }
  const over = await tx.named('budgets.requests_over')<{ state: BudgetAskState }>`
    update spend_requests set is_over = true where org_id = ${tx.orgId} and not is_over and until_at <= ${now} returning state`
  if (over.some((r) => r.state === 'granted')) await rulesChanged(tx)
  return { told: due.length, over: over.length }
}
