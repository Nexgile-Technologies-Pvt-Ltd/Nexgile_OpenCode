/** What the page of the budgets reads and writes (CTL-1): how each budget stands, for whom, and what the month that goes on has cost. */
import type { OrgTx } from '@nexgile/db'
import { BUDGET_PEOPLE_PAGE, BUDGET_PERIODS, BUDGET_WORKS, BUDGETS_NAMED_MAX, type Budget, type BudgetList, type OwnBudgets, type PersonBudget, type SpendWork } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { offerOf } from '../ai-settings/model-words.ts'
import { decodeCursor, encodeCursor } from '../orgs/store.ts'
import { olderWorkspaces } from '../rule-sets/older.ts'
import { largestEach, ownBudgets, raisedBy, stateOf, toUsd, type BudgetRow, type OwnBudgetRow, type Raise } from './budget-rules.ts'
import { isSubjectOf, readRaises, rulesWith, spendTimeZone, subjectOf } from './budgets.ts'
import { forecast, spanOf, type Span } from './local-days.ts'
import { placesOfAll, readGroupBudgets, type Place } from './spend-groups.ts'
import { budgetsVersion, byWork, ORG_SUBJECT, personSubject, sumsOf, UNREPORTED, type SumAsked } from './spend.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

/** What runners said they used and did not report yet, for one person (null: nobody), their group and kind of work. */
export interface OnTheWay {
  userId: string | null
  groupId: string | null
  work: SpendWork
  microusd: number
}

interface Person {
  id: string
  name: string
}

type Named = BudgetRow & { person: Person | null; us: string }

export async function onTheWay(tx: OrgTx): Promise<OnTheWay[]> {
  return tx.named('budgets.on_the_way')<OnTheWay>`
    select user_id::text as "userId", group_id::text as "groupId", work, sum(greatest(0, told_microusd + measured_microusd - recorded_microusd - gap_microusd))::float8 as microusd
    from spend_purses where org_id = ${tx.orgId} and settled_at is null group by 1, 2, 3`
}

/** All work before a single kind, and a day before a month. */
const inOrder = (a: BudgetRow, b: BudgetRow): number => BUDGET_WORKS.indexOf(a.work) - BUDGET_WORKS.indexOf(b.work) || BUDGET_PERIODS.indexOf(a.period) - BUDGET_PERIODS.indexOf(b.period)

export const inWork = (work: BudgetRow['work'], of: SpendWork): boolean => work === 'all' || work === of
export const sum = (rows: readonly { microusd: number }[]): number => rows.reduce((n, r) => n + r.microusd, 0)

/** Budgets with the names of their people; an exception of somebody who is not here any more says nothing. `after`: a page of the exceptions, by name. */
async function named(tx: OrgTx, which: { exceptions: boolean; id?: string; q?: string; cursor?: string; limit?: number }): Promise<Named[]> {
  const after = decodeCursor(which.cursor)
  return (
    await tx.named('budgets.named')<Omit<Named, 'person'> & { name: string | null }>`
      select b.id::text as id, b.scope, b.user_id::text as "userId", b.work, b.period, b.amount_microusd::float8 as amount, b.warn_percent as "warnPercent", b.version, b.updated_at as "updatedAt",
        (extract(epoch from b.created_at) * 1000000)::bigint::text as us, coalesce(nullif(u.display_name, ''), u.primary_email, '') as name
      from spend_budgets b left join users u on u.id = b.user_id
      where b.org_id = ${tx.orgId} and (b.user_id is not null) = ${which.exceptions}
        and (${which.id ?? null}::uuid is null or b.id = ${which.id ?? null}::uuid)
        and (b.user_id is null or exists (select 1 from memberships m where m.org_id = b.org_id and m.user_id = b.user_id)
          or exists (select 1 from org_guests g where g.org_id = b.org_id and g.user_id = b.user_id and g.ended_at is null))
        and ${holdsWords(tx, tx.fragment`concat_ws(' ', u.display_name, u.primary_email)`, which.q)}
        and (${after?.us ?? null}::bigint is null or ((extract(epoch from b.created_at) * 1000000)::bigint, b.id) < (${after?.us ?? null}::bigint, ${after?.id ?? null}::uuid))
      order by b.created_at desc, b.id desc limit ${which.limit ?? null}`
  ).map(({ name, ...b }) => ({ ...b, person: b.userId ? { id: b.userId, name: (name ?? '').slice(0, 200) } : null }))
}

export interface PersonUsed {
  person: Person
  used: number
}

/** What each person used in a span who has no exception for this kind of work; whoever has something else because of a group among them. */
export async function usedByEach(tx: OrgTx, budget: Pick<BudgetRow, 'work'>, span: Span, ways: readonly OnTheWay[]): Promise<PersonUsed[]> {
  const rows = await tx.named('budgets.used_by_each')<{ id: string; name: string | null; used: number }>`
    with used as (
      select b.subject, sum(b.microusd)::float8 as used from spend_buckets b
      where b.org_id = ${tx.orgId} and b.subject like 'user:%' and b.at >= ${span.start} and b.at < ${span.end} and (${budget.work} = 'all' or b.work = ${budget.work})
      group by b.subject
    )
    select u.id::text as id, coalesce(nullif(u.display_name, ''), u.primary_email, '') as name, coalesce(used.used, 0) as used
    from users u left join used on used.subject = 'user:' || u.id
    where (used.used > 0 or u.id = any (select user_id from spend_purses p where p.org_id = ${tx.orgId} and p.settled_at is null))
      and (exists (select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = u.id) or exists (select 1 from org_guests g where g.org_id = ${tx.orgId} and g.user_id = u.id and g.ended_at is null))
      and not exists (select 1 from spend_budgets e where e.org_id = ${tx.orgId} and e.user_id = u.id and e.work = ${budget.work})`
  return rows
    .map((r) => ({ person: { id: r.id, name: (r.name ?? '').slice(0, 200) }, used: r.used + sum(ways.filter((w) => w.userId === r.id && inWork(budget.work, w.work))) }))
    .filter((r) => r.used > 0)
    .sort((a, b) => b.used - a.used)
}

const answerOf = (b: Named, span: Span, used: number, now: Date, people: Budget['people'] = null): Budget => ({
  id: b.id,
  scope: b.scope as Budget['scope'],
  user: b.person,
  work: b.work,
  period: b.period,
  // The amount as it was set, and beside it what was given on top; its state counts both
  amountUsd: b.amount === null ? null : toUsd(b.amount - (b.raised ?? 0)),
  ...(b.raised && b.scope !== 'each_person' ? { raisedUsd: toUsd(b.raised) } : {}),
  warnPercent: b.warnPercent,
  usedUsd: toUsd(used),
  forecastUsd: b.scope === 'each_person' ? null : usdOrNull(forecast(used, span, now)),
  state: stateOf(used, b.amount, b.warnPercent),
  people,
  startedAt: span.start.toISOString(),
  resetsAt: span.end.toISOString(),
  version: b.version,
  updatedAt: b.updatedAt.toISOString(),
})

const usdOrNull = (micro: number | null): number | null => (micro === null ? null : toUsd(micro))

/** What was used of budgets that are for one subject each: the organisation, or the person of an exception. */
async function usedOf(tx: OrgTx, budgets: readonly Named[], spans: (b: BudgetRow) => Span, ways: readonly OnTheWay[]): Promise<number[]> {
  const asked: SumAsked[] = budgets.map((b) => ({ subject: b.userId ? personSubject(b.userId) : ORG_SUBJECT, work: b.work, ...spans(b) }))
  const sums = await sumsOf(tx, asked)
  return budgets.map((b, i) => sums[i]! + sum(ways.filter((w) => (b.userId === null || w.userId === b.userId) && inWork(b.work, w.work))))
}

export function spansAt(now: Date, timeZone: string): (b: Pick<BudgetRow, 'period'>) => Span {
  const known = new Map<string, Span>()
  return ({ period }) => {
    const span = known.get(period) ?? spanOf(period, now, timeZone)
    known.set(period, span)
    return span
  }
}

/** Who has the value that is for each person: whoever has a value of a group for the same kind of work has not. */
function hasEach(groups: Awaited<ReturnType<typeof readGroupBudgets>>, places: ReadonlyMap<string, Place>): (budget: Pick<BudgetRow, 'work'>, userId: string) => boolean {
  return ({ work }, userId) => largestEach(groups, places.get(userId)?.groups ?? [], work) === null
}

/** How the value for each person stands for each of them, with what was given to single people on top. */
const eachStands = (budget: BudgetRow, people: readonly PersonUsed[], raises: readonly Raise[]): Array<PersonUsed & { own: BudgetRow; state: Budget['state'] }> =>
  people.map((p) => {
    const own = raisedBy(budget, p.person.id, raises)
    return { ...p, own, state: stateOf(p.used, own.amount, own.warnPercent) }
  })
const countStates = (states: readonly { state: Budget['state'] }[]) => ({ active: states.length, warned: states.filter((s) => s.state === 'warned').length, ended: states.filter((s) => s.state === 'ended').length })

interface Near extends PersonBudget {
  share: number
}

const nearOf = (budget: BudgetRow, person: Person, used: number, span: Span): Near[] => {
  const state = stateOf(used, budget.amount, budget.warnPercent)
  if (state === 'ok' || budget.amount === null) return []
  return [
    {
      user: person,
      budgetId: budget.id,
      work: budget.work,
      period: budget.period,
      amountUsd: toUsd(budget.amount),
      usedUsd: toUsd(used),
      state,
      resetsAt: span.end.toISOString(),
      share: budget.amount === 0 ? Number.POSITIVE_INFINITY : used / budget.amount,
    },
  ]
}

export async function listBudgets(tx: OrgTx, now: Date): Promise<BudgetList> {
  const timeZone = await spendTimeZone(tx)
  const spans = spansAt(now, timeZone)
  const ways = await onTheWay(tx)
  const raises = await readRaises(tx, now)
  const general = (await named(tx, { exceptions: false })).sort(inOrder)
  const exceptions = (await named(tx, { exceptions: true })).map((b) => ({ ...b, ...raisedBy(b, b.userId, raises) }))
  const groups = await readGroupBudgets(tx)
  const places = groups.some((b) => b.share === 'each') ? await placesOfAll(tx, groups) : new Map<string, Place>()
  const isForEach = hasEach(groups, places)
  const near: Near[] = []

  const forOrg = general.filter((b) => b.scope === 'organization').map((b) => ({ ...b, ...raisedBy(b, null, raises) }))
  const orgUsed = await usedOf(tx, forOrg, spans, ways)
  const budgets = forOrg.map((b, i) => answerOf(b, spans(b), orgUsed[i]!, now))
  for (const b of general.filter((g) => g.scope === 'each_person')) {
    const span = spans(b)
    const people = eachStands(b, (await usedByEach(tx, b, span, ways)).filter((p) => isForEach(b, p.person.id)), raises)
    budgets.push(answerOf(b, span, people[0]?.used ?? 0, now, countStates(people)))
    near.push(...people.flatMap((p) => nearOf(p.own, p.person, p.used, span)))
  }
  near.push(...(await nearInGroups(tx, groups, places, raises, spans, ways)))
  const theirs = await usedOf(tx, exceptions, spans, ways)
  near.push(...exceptions.flatMap((b, i) => nearOf(b, b.person!, theirs[i]!, spans(b))))

  const month = spanOf('month', now, timeZone)
  const works = await withWays(tx, ORG_SUBJECT, month, ways)
  const used = sum(works)
  const unpriced = await tx.named('budgets.without_price')<{ model: string }>`
    select distinct model from spend_entries where org_id = ${tx.orgId} and not priced and at >= ${month.start} order by model limit ${BUDGETS_NAMED_MAX}`
  const offered = (await offerOf(tx)).models.filter((m) => m.hasNoPrice).map((m) => m.model)
  const [missing] = await tx.named('budgets.unreported')<{ microusd: number }>`
    select coalesce(sum(microusd), 0)::float8 as microusd from spend_entries where org_id = ${tx.orgId} and at >= ${month.start} and model = ${UNREPORTED}`
  return {
    budgets,
    exceptions: exceptions.length,
    month: { usedUsd: toUsd(used), forecastUsd: usdOrNull(forecast(used, month, now)), startedAt: month.start.toISOString(), resetsAt: month.end.toISOString(), byWork: worksJson(works) },
    near: near
      .sort((a, b) => b.share - a.share || a.user.name.localeCompare(b.user.name))
      .slice(0, BUDGETS_NAMED_MAX)
      .map(({ share: _, ...rest }) => rest),
    withoutPrice: [...new Set([...unpriced.map((r) => r.model), ...offered])].slice(0, BUDGETS_NAMED_MAX),
    unreportedUsd: toUsd(missing!.microusd),
    timeZone,
    older: budgets.length + exceptions.length + groups.length > 0 ? await olderWorkspaces(tx, now) : { count: 0, first: [] },
  }
}

const worksJson = (works: readonly { work: SpendWork; microusd: number }[]) => works.map((w) => ({ work: w.work, usedUsd: toUsd(w.microusd) }))

/** Whoever is near the end of what each of their group has. */
async function nearInGroups(
  tx: OrgTx,
  groups: Awaited<ReturnType<typeof readGroupBudgets>>,
  places: ReadonlyMap<string, Place>,
  raises: readonly Raise[],
  spans: (b: Pick<BudgetRow, 'period'>) => Span,
  ways: readonly OnTheWay[],
): Promise<Near[]> {
  const near: Near[] = []
  for (const work of new Set(groups.filter((b) => b.share === 'each').map((b) => b.work))) {
    const used = new Map<string, PersonUsed[]>()
    for (const period of new Set(groups.filter((b) => b.share === 'each' && b.work === work).map((b) => b.period))) used.set(period, await usedByEach(tx, { work }, spans({ period }), ways))
    for (const [period, people] of used) {
      for (const p of people) {
        const held = largestEach(groups, places.get(p.person.id)?.groups ?? [], work)
        if (held?.period === period) near.push(...nearOf(raisedBy({ ...held, scope: 'each_person', userId: null }, p.person.id, raises), p.person, p.used, spans(held)))
      }
    }
  }
  return near
}

/** What a subject used by kind of work, with what is on the way. */
export async function withWays(tx: OrgTx, subject: string, span: Span, ways: readonly OnTheWay[]): Promise<Array<{ work: SpendWork; microusd: number }>> {
  const sums = new Map((await byWork(tx, subject, span)).map((r) => [r.work, r.microusd]))
  for (const w of ways) if (w.microusd > 0 && (subject === ORG_SUBJECT || (w.userId !== null && personSubject(w.userId) === subject))) sums.set(w.work, (sums.get(w.work) ?? 0) + w.microusd)
  return [...sums].map(([work, microusd]) => ({ work, microusd })).sort((a, b) => b.microusd - a.microusd || (a.work < b.work ? -1 : 1))
}

export async function listExceptions(tx: OrgTx, now: Date, page: { q?: string; cursor?: string }): Promise<{ items: Budget[]; nextCursor: string | null }> {
  const q = page.q?.trim() || undefined
  const raises = await readRaises(tx, now)
  const rows = (await named(tx, { exceptions: true, q, cursor: page.cursor, limit: BUDGET_PEOPLE_PAGE + 1 })).map((b) => ({ ...b, ...raisedBy(b, b.userId, raises) }))
  const items = rows.slice(0, BUDGET_PEOPLE_PAGE)
  const spans = spansAt(now, await spendTimeZone(tx))
  const used = await usedOf(tx, items, spans, await onTheWay(tx))
  const last = items.at(-1)
  return { items: items.map((b, i) => answerOf(b, spans(b), used[i]!, now)), nextCursor: rows.length > BUDGET_PEOPLE_PAGE && last ? encodeCursor(last.us, last.id) : null }
}

export async function budgetById(tx: OrgTx, id: string): Promise<OwnBudgetRow | null> {
  const [row] = await tx.named('budgets.get')<OwnBudgetRow>`
    select id::text as id, scope, user_id::text as "userId", work, period, amount_microusd::float8 as amount, warn_percent as "warnPercent", version, updated_at as "updatedAt"
    from spend_budgets where org_id = ${tx.orgId} and id = ${id}`
  return row ?? null
}

/** One budget as the page shows it, right after it was changed. */
export async function budgetJson(tx: OrgTx, id: string, isException: boolean, now: Date): Promise<Budget> {
  const [found] = await named(tx, { exceptions: isException, id })
  if (!found) throw new ApiError('not_found')
  const raises = await readRaises(tx, now)
  const b = found.scope === 'each_person' ? found : { ...found, ...raisedBy(found, found.userId, raises) }
  const span = spanOf(b.period, now, await spendTimeZone(tx))
  const ways = await onTheWay(tx)
  if (b.scope !== 'each_person') return answerOf(b, span, (await usedOf(tx, [b], () => span, ways))[0]!, now)
  const groups = await readGroupBudgets(tx)
  const isForEach = hasEach(groups, groups.some((g) => g.share === 'each') ? await placesOfAll(tx, groups) : new Map())
  const people = eachStands(b, (await usedByEach(tx, b, span, ways)).filter((p) => isForEach(b, p.person.id)), raises)
  return answerOf(b, span, people[0]?.used ?? 0, now, countStates(people))
}

/** One's own first, then what one's group shares, then the organisation's. */
const MINE: Readonly<Record<BudgetRow['scope'], number>> = { person: 0, each_person: 0, group: 1, organization: 2 }

/** A person's own use. What the organisation may spend, and did, is for those who may see it: here is only whether that is at its end. */
export async function ownBudgetsJson(tx: OrgTx, userId: string, rows: readonly BudgetRow[], now: Date): Promise<OwnBudgets> {
  const timeZone = await spendTimeZone(tx)
  const spans = spansAt(now, timeZone)
  const ways = await onTheWay(tx)
  const { groups, raises, placeOf } = await rulesWith(tx, rows, now)
  const mine = ownBudgets(rows, userId, { groups, raises, place: await placeOf(userId) }).sort((a, b) => MINE[a.scope] - MINE[b.scope] || inOrder(a, b))
  const sums = await sumsOf(tx, mine.map((b) => ({ subject: subjectOf(b, userId), work: b.work, ...spans(b) })))
  const subject = personSubject(userId)
  const today = await withWays(tx, subject, spanOf('day', now, timeZone), ways)
  const month = await withWays(tx, subject, spanOf('month', now, timeZone), ways)
  return {
    budgets: mine.map((b, i) => {
      const isOrg = b.scope === 'organization'
      const used = sums[i]! + sum(ways.filter((w) => isSubjectOf(b, w, userId) && inWork(b.work, w.work)))
      const state = stateOf(used, b.amount, b.warnPercent)
      return {
        id: b.id,
        scope: b.scope,
        ...(b.group ? { group: { id: b.group.id, name: b.group.name } } : {}),
        work: b.work,
        period: b.period,
        amountUsd: isOrg || b.amount === null ? null : toUsd(b.amount),
        usedUsd: isOrg ? null : toUsd(used),
        state: isOrg && state === 'warned' ? 'ok' : state,
        resetsAt: spans(b).end.toISOString(),
      }
    }),
    today: { usedUsd: toUsd(sum(today)), byWork: worksJson(today) },
    month: { usedUsd: toUsd(sum(month)), byWork: worksJson(month) },
    onTheWayUsd: toUsd(sum(ways.filter((w) => w.userId === userId))),
    asOf: now.toISOString(),
    timeZone,
  }
}

/**
 * Runners hear of a change with their next heartbeat, and ask again before their next call. The new amount may warn, and end, again. A workspace that sleeps
 * until there is money again is woken, so that what waits in it asks too.
 */
export async function budgetChanged(tx: OrgTx, budgetId: string | null): Promise<number> {
  if (budgetId) await tx.named('budgets.notices_again')`delete from spend_notices where org_id = ${tx.orgId} and budget_id = ${budgetId}`
  return rulesChanged(tx)
}

/** What holds is not what it was: runners ask again, and what waits for money looks whether there is some. */
export async function rulesChanged(tx: OrgTx): Promise<number> {
  await tx.named('budgets.version_up')`
    insert into spend_orgs (org_id, version) values (${tx.orgId}, 1) on conflict (org_id) do update set version = spend_orgs.version + 1`
  await tx.named('budgets.wake_waiting')`
    update workspaces set next_wake_at = now() where org_id = ${tx.orgId} and state = 'stopped' and desired_state = 'stopped' and next_wake_at > now()
      and id in (select workspace_id from spend_purses where org_id = ${tx.orgId} and ended_at is not null and workspace_id is not null)`
  return budgetsVersion(tx)
}
