/**
 * RPL-6: what the old and the new system answered differently, run by run (docs/specs/parallel-runs.md): taking a run in,
 * deciding on each kind of difference once, the expected differences (rules), and how many runs in a row had nothing new.
 *
 * - Every change holds the plan's row, so an import and a decision come one after the other.
 * - **A run comes in** (`importRun`): each difference is under the first rule that holds on the day of the run, or in the kind
 *   (field and pattern) that it is one of. A kind that somebody decided on is known: the new system is wrong while its bug
 *   is not closed, or the old one is wrong. The others are new, and a kind that was decided is open again when its rule no
 *   longer covers it or its bug is closed. The same differences for the same day change nothing; others need `replace`.
 * - **The numbers of a run stay as they were found.** A decision moves the rows of the last run to their rule, so that what is
 *   left can be seen, but not the numbers of the day: the count of runs without a new difference is about new ones, not about
 *   the ones that were explained later.
 * - **A rule** takes differences of its field out of the kinds that nobody decided on. Deleting it gives them back. A rule
 *   that is changed takes what waits now too; what it no longer covers is new from the next run on.
 * - Audit entries and activity hold ids, codes and counts, never a key of a case, a value, a field or a reason.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PARITY_RUN_LIMITS as LIMITS,
  type AddRunRuleBody,
  type ChangeRunRuleBody,
  type DecideRunGroupsBody,
  type ParityRun,
  type ParityRunChange,
  type ParityRunRows,
  type ParityRuns,
  type RunGroup,
  type RunGroupAgain,
  type RunGroupFacts,
} from '@nexgile/platform-client'
import { groupDifferences, patternKey, ruleFinder, ruleFor, type Difference, type DifferencePattern } from '@nexgile/spec-model/run-differences'
import { moveDate } from '@nexgile/spec-model/transition'
import { ApiError } from '../../../http/errors.ts'
import { mayOnTests } from '../../../testing/authz.ts'
import { createTestBug } from '../../../testing/bugs.ts'
import type { TestsActor, TestsEnv } from '../../../testing/service.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../../store.ts'
import { peopleOf, viewerOf } from '../reads.ts'
import { recordParity } from '../service.ts'
import { readPlan, type PlanRow } from '../sync.ts'
import type { RunRow } from './read-rows.ts'
import * as store from './store.ts'
import { compareNames } from '../../../text-search/name-order.ts'

export const PARITY_RUNS_FLAG = 'specs.parity_runs'

const refused = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

interface Open {
  plan: PlanRow
  at: Date
}
async function open(tx: OrgTx, ctx: SpecsContext, projectId: string, planId: string): Promise<Open> {
  const plan = await readPlan(tx, projectId, planId, { lock: true })
  if (!plan) throw new ApiError('not_found')
  return { plan, at: new Date(ctx.now()) }
}
const said = async (tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, plan: PlanRow, change: ParityRunChange, counts: { rows?: number; fresh?: number; groups?: number } = {}) =>
  recordParity(tx, ctx, actor, plan, 'specs.parity_runs.changed', { project_id: plan.projectId, change, ...counts })

// ---- what is shown ----

const runJson = (r: store.RunRecord & { open: number }, person: Awaited<ReturnType<typeof peopleOf>>): ParityRun => ({
  id: r.id,
  day: r.day,
  cases: r.cases,
  equal: r.equal,
  rows: r.rows,
  expected: r.expected,
  known: r.known,
  fresh: r.fresh,
  open: r.open,
  by: person(r.by),
  at: r.at.toISOString(),
  replaced: r.replaced,
  kept: r.kept,
})

export async function runsOf(tx: OrgTx, planId: string, may: Pick<ParityRuns, 'enabled' | 'mayEdit' | 'mayFile'>): Promise<ParityRuns> {
  const runs = await store.readRuns(tx, planId, LIMITS.runsListed)
  const runsInAll = await store.countRuns(tx, planId)
  const waiting = await store.readGroups(tx, planId, ['open', 'unknown'], LIMITS.groupsListed)
  const decided = await store.readGroups(tx, planId, ['new_wrong', 'old_wrong'], LIMITS.groupsListed)
  const rules = await store.readRules(tx, planId)
  const sums = runs[0] ? await store.ruleSums(tx, runs[0].id) : new Map<string, number>()
  const items = await store.itemNames(tx, planId, rules.flatMap((r) => (r.itemId ? [r.itemId] : [])))
  const person = await peopleOf(tx, [...runs, ...waiting.list, ...decided.list, ...rules].map((r) => r.by))
  const group = (g: store.GroupRow): RunGroup => ({
    id: g.id,
    version: g.version,
    field: g.field,
    pattern: g.pattern,
    state: g.state,
    again: g.again,
    note: g.note,
    bug: g.bug,
    point: g.point,
    by: person(g.by),
    at: g.at?.toISOString() ?? null,
    firstDay: g.firstDay,
    lastDay: g.lastDay,
    runId: g.runId,
    rows: g.rows,
    cases: g.cases,
    facts: g.facts,
    suggestion: g.suggestion,
  })
  return {
    planId,
    ...may,
    goal: await store.readGoal(tx, planId),
    quiet: await store.readQuiet(tx, planId),
    runs: runs.map((r) => runJson(r, person)),
    runsInAll,
    open: waiting.list.map(group),
    openInAll: waiting.total,
    decided: decided.list.map(group),
    decidedInAll: decided.total,
    rules: rules.map((r) => ({
      id: r.id,
      version: r.version,
      field: r.field,
      when: r.when,
      groups: r.groups,
      reason: r.reason,
      item: r.itemId ? { id: r.itemId, name: items.get(r.itemId) ?? null } : null,
      until: r.until,
      by: person(r.by),
      at: r.at.toISOString(),
      rows: sums.get(r.id) ?? 0,
    })),
  }
}

export async function rowsOf(tx: OrgTx, projectId: string, planId: string, runId: string, query: { of?: string | undefined; after?: number | undefined }): Promise<ParityRunRows> {
  const run = (await readPlan(tx, projectId, planId)) && (await store.readRun(tx, planId, { id: runId }))
  if (!run) throw new ApiError('not_found')
  const rows = await store.readRows(tx, run.id, query.of, query.after ?? 0, LIMITS.rowsPage + 1)
  const items = rows.slice(0, LIMITS.rowsPage)
  return { kept: run.kept, items, next: rows.length > items.length ? items.at(-1)!.n : null }
}

// ---- a run comes in ----

/** Rows looked at before others have a turn. */
const TURN = 5_000

const casesOf = (rows: ReadonlyArray<{ case: string }>): number => new Set(rows.map((r) => r.case)).size

function factsOf(rows: readonly Difference[]): RunGroupFacts {
  const groups = [...Map.groupBy(rows, (r) => r.group)].map(([name, list]) => ({ name, rows: list.length })).sort((a, b) => b.rows - a.rows || compareNames(a.name, b.name))
  const fits = ruleFor(rows)
  return { groups: groups.slice(0, LIMITS.factsListed), groupsInAll: groups.length, fits: fits as RunGroupFacts['fits'] }
}
const keyOf = (field: string, pattern: DifferencePattern): string => new Bun.CryptoHasher('sha256').update(JSON.stringify([field, patternKey(pattern)])).digest('hex')
/** Whether a decision still says what the difference is, so that it is no new one. */
const isKnown = (g: store.KnownGroup): boolean => (g.state === 'old_wrong' && !g.point?.stays) || (g.state === 'new_wrong' && g.bug !== null && !g.bug.resolved)
const reopened = (g: store.KnownGroup): RunGroupAgain | null => (g.state === 'expected' ? 'rule_over' : g.state === 'new_wrong' ? 'bug_resolved' : g.state === 'old_wrong' ? 'rule_stays' : null)

export interface SentRun {
  day: string
  cases: number
  rows: readonly RunRow[]
  digest: string
  replace: boolean
}

export async function importRun(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, sent: SentRun): Promise<{ run: ParityRun; already: boolean }> {
  const { plan, at } = await open(tx, ctx, projectId, planId)
  // a day later than today in every time zone has not come yet
  if (sent.day > moveDate(at.toISOString().slice(0, 10), 1)) throw invalid('query.day', 'has not come yet')
  const answer = async (already: boolean) => {
    const [run] = await store.readRuns(tx, plan.id, 1, sent.day)
    return { run: runJson(run!, await peopleOf(tx, [run!.by])), already }
  }
  const before = await store.readRun(tx, plan.id, { day: sent.day })
  if (before?.digest === sent.digest) return answer(true)
  if (before && !sent.replace) throw refused('parity_run_exists', 'This day has another run already.', { rows: before.rows, cases: before.cases })
  const gone = before ? await store.groupsOfRun(tx, before.id) : []
  if (before) await store.deleteRunRow(tx, before.id)

  // under a rule, or in one of the kinds
  const covers = ruleFinder(await store.readRules(tx, plan.id), sent.day)
  const sorted: store.SortedRow[] = []
  const left: store.SortedRow[] = []
  for (const row of sent.rows) {
    const to: store.SortedRow = { ...row, ruleId: covers(row)?.id ?? null, groupId: null }
    sorted.push(to)
    if (to.ruleId === null) left.push(to)
    if (sorted.length % TURN === 0) await Bun.sleep(0)
  }
  const plans = await store.knownGroups(tx, plan.id)
  const patterns = new Map([...Map.groupBy(plans, (g) => g.field)].map(([field, list]) => [field, list.map((g) => g.pattern)]))
  const byKey = new Map(plans.map((g) => [JSON.stringify([g.field, patternKey(g.pattern)]), g]))
  const added: store.NewGroup[] = []
  const seen: store.KnownGroup[] = []
  const sums: store.SumRow[] = []
  let [known, looked] = [0, 0]
  for (const found of groupDifferences(left, patterns, Math.min(LIMITS.patterns, Math.max(0, LIMITS.groups - plans.length)))) {
    const rows = found.rows.map((n) => left[n]!)
    const there = byKey.get(JSON.stringify([found.field, found.key]))
    const id = there?.id ?? Bun.randomUUIDv7()
    if (there) seen.push(there)
    else added.push({ id, field: found.field, pattern: found.pattern, key: keyOf(found.field, found.pattern) })
    if (there && isKnown(there)) known += rows.length
    for (const row of rows) row.groupId = id
    sums.push({ id, target: 'group', rows: rows.length, cases: casesOf(rows), facts: factsOf(rows) })
    looked += rows.length
    if (looked >= TURN) {
      looked = 0
      await Bun.sleep(0)
    }
  }
  for (const [id, rows] of Map.groupBy(sorted, (r) => r.ruleId)) if (id !== null) sums.push({ id, target: 'rule', rows: rows.length, cases: casesOf(rows), facts: null })

  const id = Bun.randomUUIDv7()
  await store.insertRun(tx, plan, {
    id,
    day: sent.day,
    cases: sent.cases,
    equal: sent.cases - casesOf(sent.rows),
    rows: sorted.length,
    expected: sorted.length - left.length,
    known,
    fresh: left.length - known,
    digest: sent.digest,
    by: actor.userId,
    at,
    replaced: before ? before.replaced + 1 : 0,
  })
  await store.insertGroups(tx, plan, added, sent.day, at)
  const again = seen.flatMap((g) => {
    const why = isKnown(g) ? null : reopened(g)
    return why ? [{ id: g.id, again: why }] : []
  })
  await store.seenAgain(tx, seen.map((g) => g.id), sent.day, again, at)
  await store.insertRows(tx, id, sorted)
  await store.insertSums(tx, id, sums)
  await store.tidyGroups(tx, plan.id, gone, at)
  await said(tx, ctx, actor, plan, before ? 'replaced' : 'imported', { rows: sorted.length, fresh: left.length - known })
  return answer(false)
}

export async function deleteRun(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, runId: string): Promise<void> {
  const { plan, at } = await open(tx, ctx, projectId, planId)
  const run = await store.readRun(tx, plan.id, { id: runId })
  if (!run) throw new ApiError('not_found')
  const groups = await store.groupsOfRun(tx, run.id)
  await store.deleteRunRow(tx, run.id)
  await store.tidyGroups(tx, plan.id, groups, at)
  await said(tx, ctx, actor, plan, 'run_deleted', { rows: run.rows })
}

// ---- decisions ----

/** Writes the numbers of these kinds in one run again, from their rows that no rule covers. */
async function sumAgain(tx: OrgTx, runId: string, groupIds: readonly string[]): Promise<void> {
  const byGroup = Map.groupBy(await store.rowsOfGroups(tx, runId, groupIds), (r) => r.groupId)
  await store.insertSums(
    tx,
    runId,
    groupIds.map((id) => {
      const rows = byGroup.get(id) ?? []
      return { id, target: 'group' as const, rows: rows.length, cases: casesOf(rows), facts: rows.length > 0 ? factsOf(rows) : null }
    }),
  )
}

/**
 * Puts the differences that a new or changed rule covers under it: of the chosen kinds and of all kinds of its field that nobody
 * decided on, each in the last run it was in. A kind with nothing left is an expected one from now on, and so is a chosen
 * one whose rows are gone after 90 days. Answers how many kinds that were, and what is left of the chosen ones.
 */
async function applyRule(tx: OrgTx, { plan, at }: Open, rule: store.RuleRow, chosen: readonly store.GroupRow[], by: string): Promise<{ closed: number; left: number }> {
  const waiting = await store.groupsBy(tx, plan.id, { openOf: rule.field })
  const kinds = [...new Map([...waiting, ...chosen].map((g) => [g.id, g])).values()]
  const closed: string[] = []
  let left = 0
  for (const [day, groups] of Map.groupBy(kinds, (g) => g.lastDay)) {
    const covers = ruleFinder([rule], day)
    const runId = groups.find((g) => g.runId !== null)?.runId
    const rows = runId ? await store.rowsOfGroups(tx, runId, groups.map((g) => g.id)) : []
    const mine = rows.filter((row) => covers(row) !== null)
    if (runId && mine.length > 0) {
      await store.putUnderRule(tx, runId, mine.map((row) => row.n), rule.id)
      await store.sumRule(tx, runId, rule.id)
      await sumAgain(tx, runId, [...new Set(mine.map((row) => row.groupId))])
    }
    const [all, taken] = [Map.groupBy(rows, (r) => r.groupId), Map.groupBy(mine, (r) => r.groupId)]
    for (const g of groups) {
      const rest = (all.get(g.id)?.length ?? 0) - (taken.get(g.id)?.length ?? 0)
      const isChosen = chosen.some((c) => c.id === g.id)
      if (rest === 0 && (isChosen || taken.has(g.id))) closed.push(g.id)
      else if (isChosen) left += rest
    }
  }
  await store.writeDecision(tx, closed, { state: 'expected', note: null, ruleId: rule.id, bugId: null, by }, at)
  return { closed: closed.length, left }
}

async function makeRule(tx: OrgTx, ctx: SpecsContext, { plan, at }: Open, body: AddRunRuleBody, by: string, path: string): Promise<store.RuleRow> {
  if ((await store.readRules(tx, plan.id)).length >= LIMITS.rules) throw limitReached(ctx, 'parity_run_rules', LIMITS.rules)
  await checkItem(tx, plan, body.itemId, path)
  const rule: store.RuleRow = { id: Bun.randomUUIDv7(), version: 1, field: body.field, when: body.when, groups: body.groups, reason: body.reason, itemId: body.itemId?.toLowerCase() ?? null, until: body.until, by, at }
  await store.insertRule(tx, plan, rule)
  return rule
}
async function checkItem(tx: OrgTx, plan: PlanRow, itemId: string | null, path: string): Promise<void> {
  if (itemId !== null && !(await store.itemNames(tx, plan.id, [itemId])).has(itemId.toLowerCase())) throw invalid(`${path}.itemId`, 'is not an item of this plan')
}

/** What filing a bug takes: null while the kill switch `specs.tests` is off. */
export interface Filing {
  env: TestsEnv
  actor: TestsActor
}

export async function decideGroups(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  filing: Filing | null,
  projectId: string,
  planId: string,
  body: DecideRunGroupsBody,
): Promise<{ closed: number; left: number; bug: { id: string; number: number } | null }> {
  const now = await open(tx, ctx, projectId, planId)
  const { plan, at } = now
  const versions = new Map(body.groups.map((g) => [g.id.toLowerCase(), g.version]))
  const groups = await store.groupsBy(tx, plan.id, { ids: [...versions.keys()] })
  if (groups.length !== versions.size) throw new ApiError('not_found', 'The plan has no such difference.')
  // what a rule covers is decided by the rule
  const changed = groups.filter((g) => g.version !== versions.get(g.id) || g.state === 'expected').map((g) => g.id)
  if (changed.length > 0) throw new ApiError('version_conflict', undefined, { details: { groups: changed } })

  if (body.state === 'expected') {
    if (groups.some((g) => g.field !== body.rule.field)) throw invalid('body.groups', 'has a difference of another field than the rule')
    const last = groups.map((g) => g.lastDay).sort().at(-1)!
    if (body.rule.until !== null && body.rule.until < last) throw invalid('body.rule.until', 'is before the last run with these differences')
    const rule = await makeRule(tx, ctx, now, body.rule, actor.userId, 'body.rule')
    const { closed, left } = await applyRule(tx, now, rule, groups, actor.userId)
    await said(tx, ctx, actor, plan, 'rule_added', { groups: closed })
    return { closed, left, bug: null }
  }

  const ids = groups.map((g) => g.id)
  let bug: { id: string; number: number } | null = null
  if (body.state === 'new_wrong') {
    if (!filing) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.tests' } })
    if (!(await mayOnTests(tx, actor.userId, plan.projectId, 'tests.write'))) throw new ApiError('forbidden')
    if ('number' in body.bug) {
      const found = await store.bugNumbered(tx, plan.projectId, body.bug.number)
      if (!found) throw invalid('body.bug.number', 'is not a bug of this project')
      if (found.resolved) throw invalid('body.bug.number', 'is a closed bug')
      bug = { id: found.id, number: found.number }
    } else {
      const made = await createTestBug(tx, filing.env, filing.actor, plan.projectId, body.bug)
      bug = { id: made.id, number: made.number }
    }
  }
  let pointId: string | null = null
  if (body.state === 'old_wrong' && body.point !== undefined) {
    // the old system's rules, and what people ask about them, are in the project that describes it
    const { old } = await viewerOf(tx, plan, actor, true)
    const point = old && plan.oldProjectId ? await store.pointNumbered(tx, plan.oldProjectId, body.point) : null
    if (!point) throw invalid('body.point', 'is not a rule that looks wrong of the old project')
    if (point.stays) throw invalid('body.point', 'was decided: the rule stays as it is')
    pointId = point.id
  }
  const open_ = body.state === 'open'
  await store.writeDecision(tx, ids, { state: body.state, note: 'note' in body ? (body.note ?? null) : null, ruleId: null, bugId: bug?.id ?? null, pointId, by: open_ ? null : actor.userId }, at)
  await said(tx, ctx, actor, plan, 'decided', { groups: ids.length })
  return { closed: body.state === 'new_wrong' || body.state === 'old_wrong' ? ids.length : 0, left: 0, bug }
}

// ---- expected differences ----

export async function addRule(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: AddRunRuleBody): Promise<void> {
  const now = await open(tx, ctx, projectId, planId)
  const { closed } = await applyRule(tx, now, await makeRule(tx, ctx, now, body, actor.userId, 'body'), [], actor.userId)
  await said(tx, ctx, actor, now.plan, 'rule_added', { groups: closed })
}

async function ruleIn(tx: OrgTx, plan: PlanRow, ruleId: string): Promise<store.RuleRow> {
  const rule = (await store.readRules(tx, plan.id)).find((r) => r.id === ruleId.toLowerCase())
  if (!rule) throw new ApiError('not_found', 'The plan has no such expected difference.')
  return rule
}

export async function changeRule(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, ruleId: string, body: ChangeRunRuleBody): Promise<void> {
  const now = await open(tx, ctx, projectId, planId)
  const { plan, at } = now
  const { version, ...fields } = body
  const rule = await ruleIn(tx, plan, ruleId)
  if (rule.version !== version) throw new ApiError('version_conflict', undefined, { details: { version: rule.version } })
  if (body.itemId?.toLowerCase() !== rule.itemId) await checkItem(tx, plan, body.itemId, 'body')
  const changed: store.RuleRow = { ...rule, ...fields, itemId: body.itemId?.toLowerCase() ?? null, version: version + 1 }
  await store.writeRule(tx, changed, at)
  // as a new one does: a kind that came back because the rule had ended would wait for good otherwise
  const { closed } = await applyRule(tx, now, changed, [], actor.userId)
  await said(tx, ctx, actor, plan, 'rule_changed', closed > 0 ? { groups: closed } : {})
}

/** The differences that a decision put under the rule are in their kinds again, and those are open. */
export async function deleteRule(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, ruleId: string): Promise<void> {
  const { plan, at } = await open(tx, ctx, projectId, planId)
  const rule = await ruleIn(tx, plan, ruleId)
  const back = await store.rowsBack(tx, rule)
  for (const [runId, list] of Map.groupBy(back, (b) => b.runId)) {
    await store.sumRule(tx, runId, rule.id)
    await sumAgain(tx, runId, list.map((b) => b.groupId))
  }
  const reopen = await store.groupsUnder(tx, rule.id)
  await store.writeDecision(tx, reopen, { state: 'open', note: null, ruleId: null, bugId: null, by: null }, at)
  await store.deleteRuleRow(tx, rule.id, at)
  await said(tx, ctx, actor, plan, 'rule_deleted', { groups: reopen.length })
}

export async function setGoal(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, goal: number): Promise<void> {
  const { plan } = await open(tx, ctx, projectId, planId)
  if ((await store.readGoal(tx, plan.id)) === goal) return
  await store.writeGoal(tx, plan.id, goal)
  await said(tx, ctx, actor, plan, 'goal_set')
}
