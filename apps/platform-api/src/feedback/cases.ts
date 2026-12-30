/**
 * The business case of a feedback theme (SCP-8), inside the caller's `withOrg` transaction: what it is worth, what it
 * costs, and the decision. Each change writes its `feedback.case_*` audit row in the same transaction: ids, numbers,
 * states and field names only, never a text, a reason or an amount.
 *
 * - **Open** (`idea`, `working`, `to_decide`): people who may triage write it (`saveCase`), with the version they saw.
 * - **Decided** (`yes`, `no`, `later`): the case stays as it was decided (409 `case_decided`). Only `decideCase` changes
 *   it, with a reason that is not the last one's (422 `case_reason_same`): another outcome, or `reopened`, back to
 *   `to_decide`. Every decision stays in `feedback_theme_decisions`.
 * - **Later** comes back on its date: from that UTC day a case reads as `to_decide` (`stateOn`), and the worker's job
 *   writes it, adds `returned` to the history and tells the people (case-reminders.ts). A person who acts before the job
 *   ran gets the same (`settleReturn`).
 * - **Shipped**: a theme marked shipped starts the wait for the one question whether the value of a `yes` came true
 *   (`markCaseShipped`); anyone who may triage answers it (`setCaseResult`).
 *
 * The rows are written under the theme's row lock, so a decision and a change see one another.
 */
import type { OrgTx } from '@nexgile/db'
import {
  EMPTY_THEME_CASE,
  isValueMeasurable,
  type SaveThemeCaseBody,
  THEME_CASE_LIMITS,
  THEME_CASE_TEXT_FIELDS,
  ThemeCaseFields,
  themeKey,
  type DecideThemeCaseBody,
  type ThemeCase,
  type ThemeCaseDecision,
  type ThemeCaseDraft,
  type ThemeCaseDetail,
  type ThemeCaseResultKind,
  type ThemeCasesQuery,
  type ThemeCaseSort,
  type ThemeCaseState,
  type ThemeCaseSummary,
  type ThemeStatus,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { uuidArray } from '../modules/storage/lifecycle.ts'
import type { FeedbackActor, FeedbackEnv } from './service.ts'
import { themeCounts, type ThemeRow } from './store.ts'

export const THEME_CASES_FLAG = 'specs.theme_cases'

const L = THEME_CASE_LIMITS
const DAY_MS = 86_400_000

/** The UTC day of a moment, `2026-12-22`. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

// ---- rows ----

interface CaseRow {
  themeId: string
  projectId: string
  state: ThemeCaseState
  laterOn: string | null
  problem: string | null
  audience: string | null
  value: string | null
  measure: string | null
  risks: string | null
  doNothing: string | null
  figures: Pick<ThemeCaseFields, 'people' | 'valueAmount' | 'cost'>
  shippedAt: Date | null
  result: ThemeCaseResultKind | null
  resultNote: string | null
  resultBy: string | null
  resultByName: string | null
  resultAt: Date | null
  updatedAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  c.theme_id as "themeId", c.project_id as "projectId", c.state, to_char(c.later_on, 'YYYY-MM-DD') as "laterOn", c.problem, c.audience, c.value, c.measure, c.risks,
  c.do_nothing as "doNothing", c.figures, c.shipped_at as "shippedAt", c.result, c.result_note as "resultNote", c.result_by as "resultBy",
  ru.display_name as "resultByName", c.result_at as "resultAt", c.updated_at as "updatedAt"`

async function readRow(tx: OrgTx, themeId: string): Promise<CaseRow | null> {
  const rows = await tx.named('feedback.case')<CaseRow>`
    select ${COLUMNS(tx)} from feedback_theme_cases c left join users ru on ru.id = c.result_by where c.org_id = ${tx.orgId} and c.theme_id = ${themeId}`
  return rows[0] ?? null
}

interface DecisionRow {
  id: string
  themeId: string
  decision: ThemeCaseDecision['decision']
  laterOn: string | null
  reason: string | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date
}

const DECISION_COLUMNS = (tx: OrgTx) => tx.fragment`
  d.id, d.theme_id as "themeId", d.decision, to_char(d.later_on, 'YYYY-MM-DD') as "laterOn", d.reason, d.decided_by as "decidedBy",
  u.display_name as "decidedByName", d.decided_at as "decidedAt"`

async function readDecisions(tx: OrgTx, themeId: string): Promise<DecisionRow[]> {
  return tx.named('feedback.case_decisions')<DecisionRow>`
    select ${DECISION_COLUMNS(tx)} from feedback_theme_decisions d left join users u on u.id = d.decided_by
    where d.org_id = ${tx.orgId} and d.theme_id = ${themeId} order by d.decided_at desc, d.id desc limit ${L.decisions}`
}

// ---- what a case answers ----

const iso = (d: Date) => new Date(d).toISOString()
const nameOf = (name: string | null) => (name ? name.slice(0, 200) : null)

/** The state on `today`: a `later` whose day has come waits for a decision again, whether or not the job wrote it yet. */
export const stateOn = (row: Pick<CaseRow, 'state' | 'laterOn'>, today: string): ThemeCaseState => (row.state === 'later' && row.laterOn !== null && row.laterOn <= today ? 'to_decide' : row.state)

const isOpen = (state: ThemeCaseState): state is 'idea' | 'working' | 'to_decide' => state === 'idea' || state === 'working' || state === 'to_decide'

const decisionJson = (d: DecisionRow): ThemeCaseDecision => ({
  id: d.id,
  decision: d.decision,
  laterOn: d.laterOn,
  reason: d.reason,
  decidedBy: d.decidedBy,
  decidedByName: nameOf(d.decidedByName),
  decidedAt: iso(d.decidedAt),
})

/** What the case says; numbers this release cannot read show as none (`figures` is written by `saveCase` only). */
function fieldsOf(row: CaseRow): ThemeCaseFields {
  const texts = Object.fromEntries(THEME_CASE_TEXT_FIELDS.map((f) => [f, row[f]])) as Pick<ThemeCaseFields, (typeof THEME_CASE_TEXT_FIELDS)[number]>
  const { people, valueAmount, cost } = ThemeCaseFields.shape
  const read = <T,>(schema: z.ZodType<T>, value: unknown): T | null => {
    const parsed = schema.safeParse(value ?? null)
    return parsed.success ? parsed.data : null
  }
  return { ...texts, people: read(people, row.figures.people), valueAmount: read(valueAmount, row.figures.valueAmount), cost: read(cost, row.figures.cost) }
}

function caseJson(row: CaseRow, newest: DecisionRow | undefined, today: string): ThemeCase {
  const state = stateOn(row, today)
  const fields = fieldsOf(row)
  return {
    state,
    laterOn: state === 'later' ? row.laterOn : null,
    ...fields,
    valueMeasurable: isValueMeasurable(fields),
    decision: !isOpen(state) && newest ? decisionJson(newest) : null,
    resultDue: state === 'yes' && row.shippedAt !== null && row.result === null,
    result: row.result && row.resultAt ? { result: row.result, note: row.resultNote, by: row.resultBy, byName: nameOf(row.resultByName), at: iso(row.resultAt) } : null,
    updatedAt: iso(row.updatedAt),
  }
}

/** A theme's case with every decision about it, or null. */
export async function caseOfTheme(tx: OrgTx, themeId: string, now: number): Promise<ThemeCaseDetail | null> {
  const row = await readRow(tx, themeId)
  if (!row) return null
  const decisions = await readDecisions(tx, themeId)
  return { ...caseJson(row, decisions[0], dayOf(now)), decisions: decisions.map(decisionJson) }
}

/** The state of each theme's case (themes without one are left out): the badge of the themes' list. */
export async function caseStates(tx: OrgTx, themeIds: readonly string[], now: number): Promise<Map<string, ThemeCaseState>> {
  if (themeIds.length === 0) return new Map()
  const rows = await tx.named('feedback.case_states')<{ themeId: string; state: ThemeCaseState; laterOn: string | null }>`
    select theme_id as "themeId", state, to_char(later_on, 'YYYY-MM-DD') as "laterOn" from feedback_theme_cases
    where org_id = ${tx.orgId} and theme_id = any(${uuidArray(themeIds)}::uuid[])`
  const today = dayOf(now)
  return new Map(rows.map((r) => [r.themeId, stateOn(r, today)]))
}

// ---- the list ----

interface Sortable {
  number: number
  case: Pick<ThemeCase, 'valueAmount' | 'cost'>
}

const unitKey = (unit: string) => unit.trim().toLowerCase()

/**
 * `value`: the largest first; `cost`: the smallest first (S, M, L, then amounts). An amount is compared with others of its
 * unit only: the unit most cases have comes first, then the others by name. Cases without one come last, by number.
 */
export function sortCases<T extends Sortable>(cases: readonly T[], sort: ThemeCaseSort): T[] {
  const amount = (c: T) => (sort === 'value' ? c.case.valueAmount : c.case.cost && 'amount' in c.case.cost ? c.case.cost : null)
  const size = (c: T) => (sort === 'cost' && c.case.cost && 'size' in c.case.cost ? { S: 0, M: 1, L: 2 }[c.case.cost.size] : null)
  if (sort === 'number') return [...cases].sort((a, b) => a.number - b.number)
  const units = new Map<string, number>()
  for (const c of cases) {
    const a = amount(c)
    if (a) units.set(unitKey(a.unit), (units.get(unitKey(a.unit)) ?? 0) + 1)
  }
  const order = [...units].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([unit]) => unit)
  const rank = (c: T): [number, number, number] => {
    const s = size(c)
    if (s !== null) return [0, 0, s]
    const a = amount(c)
    if (a) return [1, order.indexOf(unitKey(a.unit)), sort === 'value' ? -a.amount : a.amount]
    return [2, 0, 0]
  }
  return [...cases].sort((x, y) => {
    const a = rank(x)
    const b = rank(y)
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || x.number - y.number
  })
}

/** The project's cases with their themes (an archived theme's too: a no is worth finding again). */
export async function listCases(tx: OrgTx, projectId: string, query: ThemeCasesQuery, now: number): Promise<ThemeCaseSummary[]> {
  const numbers = query.themes ? query.themes.split(',').map(Number) : null
  const rows = await tx.named('feedback.cases_list')<CaseRow & { number: number; title: string; status: ThemeStatus }>`
    select ${COLUMNS(tx)}, t.number, t.title, t.status
    from feedback_theme_cases c join feedback_themes t on t.org_id = c.org_id and t.id = c.theme_id left join users ru on ru.id = c.result_by
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
      and (${numbers === null}::boolean or t.number = any(${`{${(numbers ?? []).join(',')}}`}::int[]))
    order by t.number limit ${L.list}`
  const today = dayOf(now)
  const wanted = query.state ? rows.filter((r) => stateOn(r, today) === query.state) : rows
  const ids = wanted.map((r) => r.themeId)
  const newest = new Map<string, DecisionRow>()
  if (ids.length > 0) {
    const found = await tx.named('feedback.cases_newest')<DecisionRow>`
      select distinct on (d.theme_id) ${DECISION_COLUMNS(tx)} from feedback_theme_decisions d left join users u on u.id = d.decided_by
      where d.org_id = ${tx.orgId} and d.theme_id = any(${uuidArray(ids)}::uuid[]) order by d.theme_id, d.decided_at desc, d.id desc`
    for (const d of found) newest.set(d.themeId, d)
  }
  const counts = await themeCounts(tx, ids)
  const items = wanted.map((r) => ({
    number: r.number,
    theme: { id: r.themeId, key: themeKey(r.number), number: r.number, title: r.title, status: r.status, itemCount: counts.get(r.themeId)?.total ?? 0 },
    case: caseJson(r, newest.get(r.themeId), today),
  }))
  return sortCases(items, query.sort).map(({ theme, case: c }) => ({ theme, case: c }))
}

// ---- changes ----

type CaseAudit = 'feedback.case_saved' | 'feedback.case_removed' | 'feedback.case_decided' | 'feedback.case_returned' | 'feedback.case_result'

async function audit(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor | null, action: CaseAudit, theme: Pick<ThemeRow, 'id' | 'projectId' | 'number'>, details: Record<string, unknown>): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: actor ? { type: 'user', id: actor.userId } : { type: 'system', id: null },
      target: { type: 'feedback_theme', id: theme.id },
      outcome: 'success',
      details: { project_id: theme.projectId, number: theme.number, ...details },
      ip: null,
      userAgent: actor?.userAgent ?? null,
      requestId: env.requestId ?? null,
      ...(actor?.by ? { feed: actor.by } : {}),
    },
    tx,
  )
  env.log?.info('Theme case changed', { event: action, project_id: theme.projectId, theme_id: theme.id, ...details })
}

/** 409 `version_conflict` with the case as it is, unless `seen` is its version (null: the theme has none). */
async function requireSeen(tx: OrgTx, env: FeedbackEnv, row: CaseRow | null, themeId: string, seen: string | null): Promise<void> {
  const same = row ? seen !== null && new Date(seen).getTime() === new Date(row.updatedAt).getTime() : seen === null
  if (!same) throw new ApiError('version_conflict', 'Someone else changed this case since you opened it; nothing was changed.', { details: { current: await caseOfTheme(tx, themeId, env.now()) } })
}

const nextUpdate = (tx: OrgTx, now: Date) => tx.fragment`updated_at = greatest(${now}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')`

/** The case under the theme's lock, its return written when its day came (the version a person saw before stays theirs). */
async function lockedCase(tx: OrgTx, env: FeedbackEnv, theme: ThemeRow, seen: string | null): Promise<CaseRow | null> {
  const row = await readRow(tx, theme.id)
  await requireSeen(tx, env, row, theme.id, seen)
  if (!row || !(await settleReturn(tx, env, theme, row))) return row
  return readRow(tx, theme.id)
}

/** Writes the return of a `later` whose day came: `to_decide`, with `returned` in the history. Whether it did. */
export async function settleReturn(tx: OrgTx, env: FeedbackEnv, theme: Pick<ThemeRow, 'id' | 'projectId' | 'number'>, row: Pick<CaseRow, 'state' | 'laterOn'>): Promise<boolean> {
  if (row.state !== 'later' || stateOn(row, dayOf(env.now())) === 'later') return false
  const now = new Date(env.now())
  await tx.named('feedback.case_returned')`
    update feedback_theme_cases set state = 'to_decide', later_on = null, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and theme_id = ${theme.id}`
  await insertDecision(tx, theme, { decision: 'returned', laterOn: null, reason: null, decidedBy: null }, now)
  await audit(tx, env, null, 'feedback.case_returned', theme, {})
  return true
}

async function insertDecision(tx: OrgTx, theme: Pick<ThemeRow, 'id' | 'projectId'>, d: { decision: ThemeCaseDecision['decision']; laterOn: string | null; reason: string | null; decidedBy: string | null }, now: Date): Promise<void> {
  await tx.named('feedback.case_decision_insert')`
    insert into feedback_theme_decisions (id, org_id, project_id, theme_id, decision, later_on, reason, decided_by, decided_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${theme.projectId}, ${theme.id}, ${d.decision}, ${d.laterOn}::date, ${d.reason}, ${d.decidedBy}, ${now})`
}

/** The body as the route's schema leaves it: texts trimmed, an empty one null. */
export type SavedCase = z.output<typeof SaveThemeCaseBody>

/**
 * Starts or changes a theme's case (`theme` locked by the caller). 409 `version_conflict` for a version that is not the
 * one seen, 409 `case_decided` once decided. Nothing is written when nothing changes.
 */
export async function saveCase(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, theme: ThemeRow, body: SavedCase): Promise<void> {
  const row = await lockedCase(tx, env, theme, body.updatedAt)
  if (row && !isOpen(row.state)) throw new ApiError('case_decided')
  const { state, updatedAt: _seen, ...next } = body
  const now = new Date(env.now())
  const before = row ? fieldsOf(row) : EMPTY_THEME_CASE
  const fields: string[] = (Object.keys(EMPTY_THEME_CASE) as Array<keyof ThemeCaseFields>).filter((f) => !sameCaseValue(next[f], before[f]))
  if (!row || row.state !== state) fields.push('state')
  if (row && fields.length === 0) return
  const figures = { people: next.people, valueAmount: next.valueAmount, cost: next.cost }
  if (!row) {
    await tx.named('feedback.case_insert')`
      insert into feedback_theme_cases (theme_id, org_id, project_id, state, problem, audience, value, measure, risks, do_nothing, figures, shipped_at, created_by, updated_by, created_at, updated_at)
      values (${theme.id}, ${tx.orgId}, ${theme.projectId}, ${state}, ${next.problem}, ${next.audience}, ${next.value}, ${next.measure}, ${next.risks}, ${next.doNothing}, ${figures}::jsonb,
              ${theme.status === 'shipped' ? now : null}, ${actor.userId}, ${actor.userId}, ${now}, ${now})`
  } else {
    await tx.named('feedback.case_update')`
      update feedback_theme_cases set state = ${state}, problem = ${next.problem}, audience = ${next.audience}, value = ${next.value}, measure = ${next.measure}, risks = ${next.risks},
        do_nothing = ${next.doNothing}, figures = ${figures}::jsonb, updated_by = ${actor.userId}, ${nextUpdate(tx, now)}
      where org_id = ${tx.orgId} and theme_id = ${theme.id}`
  }
  await audit(tx, env, actor, 'feedback.case_saved', theme, { fields, state })
}

/** Whether two values of a case's field say the same. */
export const sameCaseValue = (a: unknown, b: unknown): boolean => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null))

/**
 * An agent's draft, applied by a person (or an approved run): its fields take the place of the case's, the others stay,
 * and an idea becomes one being worked out. `seen`: the version the agent read; another one answers 409 `stale` (null:
 * the theme had no case; `undefined`: whatever there is now).
 */
export async function applyCaseDraft(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, theme: ThemeRow, draft: ThemeCaseDraft, seen: string | null | undefined): Promise<void> {
  const now = await caseOfTheme(tx, theme.id, env.now())
  if (seen !== undefined && (seen === null ? now !== null : now === null || new Date(seen).getTime() !== new Date(now.updatedAt).getTime())) {
    throw new ApiError('stale', `The case of ${themeKey(theme.number)} was changed since this was proposed: open it to see what changed.`)
  }
  if (now?.decision) throw seen === undefined ? new ApiError('case_decided') : new ApiError('stale', `The case of ${themeKey(theme.number)} was decided since this was proposed.`)
  const before = now ? (Object.fromEntries((Object.keys(EMPTY_THEME_CASE) as Array<keyof ThemeCaseFields>).map((f) => [f, now[f]])) as unknown as ThemeCaseFields) : EMPTY_THEME_CASE
  const state = now?.state === 'to_decide' ? 'to_decide' : 'working'
  await saveCase(tx, env, actor, theme, { ...before, ...draft, state, updatedAt: now?.updatedAt ?? null })
}

/** An object with its keys in order, so the same number written another way is the same. */
function canonical(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
}

/** Takes a case without any decision away (409 `case_decided` otherwise: its history stays). 404 when there is none. */
export async function removeCase(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, theme: ThemeRow): Promise<void> {
  if (!(await readRow(tx, theme.id))) throw new ApiError('not_found')
  if ((await readDecisions(tx, theme.id)).length > 0) throw new ApiError('case_decided', 'A case that was decided once stays, with its history.')
  await tx.named('feedback.case_delete')`delete from feedback_theme_cases where org_id = ${tx.orgId} and theme_id = ${theme.id}`
  await audit(tx, env, actor, 'feedback.case_removed', theme, {})
}

const sameReason = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase()

/** Takes a decision, or opens a decided case again (`theme` locked by the caller). */
export async function decideCase(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, theme: ThemeRow, body: DecideThemeCaseBody): Promise<void> {
  const invalid = (path: string, message: string, reason: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message, reason }] })
  const today = dayOf(env.now())
  if (body.laterOn && body.laterOn <= today) throw invalid('laterOn', 'must be after today', 'past')
  if (body.laterOn && Date.parse(`${body.laterOn}T00:00:00Z`) > env.now() + L.laterDays * DAY_MS) throw invalid('laterOn', 'must be within five years', 'far')
  const row = await lockedCase(tx, env, theme, body.updatedAt)
  if (!row) throw new ApiError('not_found')
  if (body.decision === 'reopened' && isOpen(row.state)) throw invalid('decision', 'is for a case that is decided', 'not_decided')
  const [counted] = await tx.named('feedback.case_decision_count')<{ n: number }>`select count(*)::int as n from feedback_theme_decisions where org_id = ${tx.orgId} and theme_id = ${theme.id}`
  // one place is kept for `returned`, which nobody can be asked to do without
  if ((counted?.n ?? 0) >= L.decisions - 1) throw new ApiError('limit_reached', `The limit decisions_per_theme_case (${L.decisions - 1}) is reached.`, { details: { limit: 'decisions_per_theme_case', max: L.decisions - 1 } })
  const [last] = await tx.named('feedback.case_last_reason')<{ reason: string }>`
    select reason from feedback_theme_decisions where org_id = ${tx.orgId} and theme_id = ${theme.id} and reason is not null order by decided_at desc, id desc limit 1`
  if (last && sameReason(last.reason, body.reason)) throw new ApiError('case_reason_same')
  const now = new Date(env.now())
  const state: ThemeCaseState = body.decision === 'reopened' ? 'to_decide' : body.decision
  await tx.named('feedback.case_decide')`
    update feedback_theme_cases set state = ${state}, later_on = ${body.laterOn ?? null}::date, updated_by = ${actor.userId}, ${nextUpdate(tx, now)}
    where org_id = ${tx.orgId} and theme_id = ${theme.id}`
  await insertDecision(tx, theme, { decision: body.decision, laterOn: body.laterOn ?? null, reason: body.reason, decidedBy: actor.userId }, now)
  await audit(tx, env, actor, 'feedback.case_decided', theme, { decision: body.decision, from: row.state })
}

/** Whether the promised value came true (`theme` locked by the caller). Said again, it takes the place of the first. */
export async function setCaseResult(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, theme: ThemeRow, body: { result: ThemeCaseResultKind; note?: string | null | undefined }): Promise<void> {
  const row = await readRow(tx, theme.id)
  if (!row) throw new ApiError('not_found')
  if (row.state !== 'yes' || row.shippedAt === null) throw new ApiError('case_not_shipped')
  const now = new Date(env.now())
  await tx.named('feedback.case_result')`
    update feedback_theme_cases set result = ${body.result}, result_note = ${body.note ?? null}, result_by = ${actor.userId}, result_at = ${now}, ${nextUpdate(tx, now)}
    where org_id = ${tx.orgId} and theme_id = ${theme.id}`
  await audit(tx, env, actor, 'feedback.case_result', theme, { result: body.result })
}

/** The theme's status changed (service.ts `updateTheme`): shipping starts the wait for the question about the value. */
export async function markCaseShipped(tx: OrgTx, themeId: string, status: ThemeStatus, now: Date): Promise<void> {
  if (status === 'shipped') await tx.named('feedback.case_shipped')`update feedback_theme_cases set shipped_at = ${now} where org_id = ${tx.orgId} and theme_id = ${themeId} and shipped_at is null`
  // an archived theme that had shipped stays shipped; one that is open or planned again did not ship after all
  else if (status !== 'archived') await tx.named('feedback.case_unshipped')`update feedback_theme_cases set shipped_at = null where org_id = ${tx.orgId} and theme_id = ${themeId} and shipped_at is not null`
}

// ---- a spec from a case ----

/** A person's text as paragraphs of a document: its lines stay, its own headings do not become the document's. */
const paragraph = (text: string) => text.replace(/^(\s{0,3})#{1,6}\s+/gm, '$1').trim()
/** A text that another sentence follows: with a full stop where its writer left it out. */
const ended = (text: string) => (/[\p{L}\p{N})\]"'%”’]$/u.test(text) ? `${text}.` : text)
const SIZE_WORDS = { S: 'Small (S)', M: 'Medium (M)', L: 'Large (L)' } as const
const basisWords = (n: { basis: 'given' | 'guess'; from: string | null }) => (n.basis === 'guess' ? 'a guess' : n.from ? `given by ${n.from}` : 'given')

/** What the first document of a spec made from a theme with a `yes` starts with: the theme's description and the case. */
export function caseIntroduction(theme: { number: number; description: string | null }, c: ThemeCaseDetail): string {
  const cost = c.cost ? ('size' in c.cost ? SIZE_WORDS[c.cost.size] : `${c.cost.amount} ${c.cost.unit} (${basisWords(c.cost)})`) : null
  const people = c.people ? `${c.people.amount} (${basisWords(c.people)})` : null
  const amount = c.valueAmount ? `${c.valueAmount.amount} ${c.valueAmount.unit} (${basisWords(c.valueAmount)})` : null
  const line = (label: string, ...parts: Array<string | null>) => {
    const said = parts.filter((p): p is string => Boolean(p))
    return said.length > 0 ? `**${label}:** ${said.map((p, i) => (i < said.length - 1 ? ended(p) : p)).join(' ')}` : null
  }
  return [
    theme.description ? paragraph(theme.description) : null,
    `This is the business case of feedback theme ${themeKey(theme.number)}${c.decision ? `, decided on ${c.decision.decidedAt.slice(0, 10)}` : ''}.`,
    line('Problem', c.problem ? paragraph(c.problem) : null),
    line('Who has it', c.audience ? paragraph(c.audience) : null, people ? `How many: ${people}.` : null),
    line('Value', c.value ? paragraph(c.value) : null, amount ? `Expected: ${amount}.` : null, c.valueMeasurable ? null : 'Value not measurable yet.'),
    line('How the value is measured', c.measure ? paragraph(c.measure) : null),
    line('Rough cost', cost),
    line('Risks', c.risks ? paragraph(c.risks) : null),
    line('If we do nothing', c.doNothing ? paragraph(c.doNothing) : null),
  ]
    .filter((p): p is string => p !== null)
    .join('\n\n')
}

/** The case as the first source of that document (TRC-1): what was decided and why, in one statement. */
export function caseStatement(theme: { number: number }, c: ThemeCaseDetail, maxChars: number): string {
  const text = `Business case of ${themeKey(theme.number)}, decided yes: ${c.decision?.reason ?? ''}${c.problem ? ` Problem: ${c.problem}` : ''}`.replace(/\s+/g, ' ').trim()
  const chars = [...text]
  return chars.length <= maxChars ? text : `${chars.slice(0, maxChars - 1).join('')}…`
}
