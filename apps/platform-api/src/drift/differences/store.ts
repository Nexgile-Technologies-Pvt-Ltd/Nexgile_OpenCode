/**
 * DFT-1: the rows of a project's differences (`drift_differences`, its places and who found it; the migration has what each column holds;
 * docs/specs/drift-checks.md, "Differences").
 *
 * - Numbers are given under the project's lock (`lockDifferences`), which "never twice" rests on too.
 * - Whether one **waits** is worked out when it is read (`waitsSql`): nobody has to answer while its pull request is not
 *   merged, or when a document of it is deleted or its repository disconnected, so that fewer than two sides are left.
 *   Nothing is written then, so it waits again when the document comes back.
 * - The locks, in this order: the project's, its documents in the order of their ids (a change of a document has it already, and
 *   takes its differences next), then the rows of differences in the order of their ids.
 */
import type { OrgTx } from '@nexgile/db'
import { DECIDED_DIFFERENCE_STATES, DIFFERENCE_LIMITS, type Difference, type DifferenceAskedTooWhy, type DifferenceAskedWhy, type DifferenceFinder, type DifferencePlaceKind, type DifferenceReopener, type DifferenceState, type ListDifferencesQuery } from '@nexgile/platform-client'
import { codeIdentity, type DifferencePlaceKey } from '@nexgile/spec-model/differences'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { isMoment, momentOf } from '../../http/moments.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

type Fragment = ReturnType<OrgTx['fragment']>

export const textArray = (tx: OrgTx, values: readonly string[]): Fragment => tx.fragment`array(select v from jsonb_array_elements_text((${{ v: values }}::jsonb) -> 'v') as v)`

// ---- a difference ----

export interface DifferenceRow {
  id: string
  projectId: string
  number: number
  question: string
  state: DifferenceState
  beforeMerge: boolean
  /** The kind of each of its places, also of those that the reader may not see. */
  sides: DifferencePlaceKind[]
  since: Date
  prRepositoryId: string | null
  prNumber: number | null
  prTitle: string | null
  prAuthor: string | null
  prMergedAt: Date | null
  responsibleId: string | null
  responsibleWhy: DifferenceAskedWhy | null
  /** The page that its person looks after, agreed to or wrote, and when. */
  responsibleDocumentId: string | null
  responsibleAt: Date | null
  /** Who gave it to them, with which line. */
  responsibleBy: string | null
  responsibleWords: string | null
  /** When the days of its person began; null while nobody is asked, and until the job of the reminders sees a row of an earlier release. */
  waitsSince: Date | null
  opinionSide: 'code' | 'text' | 'unsure' | null
  opinionReason: string | null
  askedId: string | null
  askedBy: string | null
  askedAt: Date | null
  askedWords: string | null
  decidedBy: string | null
  decidedAt: Date | null
  decideReason: string | null
  /** The position of the place that is right, when somebody named one. */
  rightPosition: number | null
  workItemId: string | null
  /** The oddity that says that the code must stay as it is (must-stay.ts). */
  openPointId: string | null
  /** The bug that was made of it last, also after it was opened again. */
  madeItemId: string | null
  suggestionIds: string[]
  /** The agent job that suggests what the documents have to say; else the code of why there is none. */
  changesJobId: string | null
  changesProblem: string | null
  /** What opened it again last, and when. */
  reopenedBy: DifferenceReopener | null
  reopenedAt: Date | null
  endedAt: Date | null
  endedWhy: 'agree' | 'not_merged' | 'same' | null
  endedRepositoryId: string | null
  endedCommit: string | null
  endedDocumentId: string | null
  endedRevision: number | null
  sameAs: string | null
  version: number
  updatedAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  d.id, d.project_id as "projectId", d.number, d.question, d.state, d.before_merge as "beforeMerge", d.sides, d.since,
  d.pr_repository_id as "prRepositoryId", d.pr_number as "prNumber", d.pr_title as "prTitle", d.pr_author as "prAuthor", d.pr_merged_at as "prMergedAt",
  d.responsible_user_id as "responsibleId", d.responsible_why as "responsibleWhy", d.responsible_document_id as "responsibleDocumentId", d.responsible_at as "responsibleAt",
  d.responsible_by as "responsibleBy", d.responsible_words as "responsibleWords", d.waits_since as "waitsSince", d.opinion_side as "opinionSide", d.opinion_reason as "opinionReason",
  d.asked_user_id as "askedId", d.asked_by as "askedBy", d.asked_at as "askedAt", d.asked_words as "askedWords",
  d.decided_by as "decidedBy", d.decided_at as "decidedAt", d.decide_reason as "decideReason", d.right_position as "rightPosition", d.work_item_id as "workItemId", d.open_point_id as "openPointId", d.made_item_id as "madeItemId", d.suggestion_ids::text[] as "suggestionIds",
  d.changes_job_id as "changesJobId", d.changes_problem as "changesProblem", d.reopened_by as "reopenedBy", d.reopened_at as "reopenedAt",
  d.ended_at as "endedAt", d.ended_why as "endedWhy", d.ended_repository_id as "endedRepositoryId", d.ended_commit as "endedCommit", d.ended_document_id as "endedDocumentId",
  d.ended_revision::int as "endedRevision", d.same_as as "sameAs", d.version, d.updated_at as "updatedAt"`

/**
 * Whether place `x` of the project is still one of its sides: its document and its passage are there, or its repository is connected to the
 * project. One that Nexgile cannot read now (repo-sync/unread.ts: the app was taken away from it, or is suspended) stays one: nobody changed
 * the code or the document, and a list that empties itself would say that both agree. It ends when a person takes the repository out of the
 * project. The project's documents and repositories are each read once for a query, not for each place. A guest of the project (SGN-10) sees
 * none of its repositories: for them a place in the code counts as there.
 */
const liveSql = (tx: OrgTx, projectId: string): Fragment => tx.fragment`(case when x.kind = 'code'
    then coalesce(x.repository_id in (select c.git_repository_id from spec_project_repositories c where c.org_id = ${tx.orgId} and c.project_id = ${projectId}), false)
      or ${projectId}::uuid in (select o.id from guest_own_projects() o (id))
    else x.gone_at is null and x.document_id in (select t.id from spec_documents t left join specs s on s.org_id = t.org_id and s.id = t.spec_id
                     where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.deleted_at is null and (t.spec_id is null or s.deleted_at is null)) end)`

/** Whether the reader sees every place of `d` that is left: not one with a role on parts of its project (SGN-7). */
const seesAllSql = (tx: OrgTx): Fragment => tx.fragment`((select public.area_open()) or d.project_id <> all ((select array(select public.area_projects()))::uuid[]))`

/**
 * Whether somebody has to answer `d`: two of its places are still there, on two sides. The places of a document that was deleted for
 * good went with it. For a reader who sees a part of the places the others count as there.
 */
export const waitsSql = (tx: OrgTx, projectId: string): Fragment => tx.fragment`(d.state in ('open', 'asked') and not d.before_merge and (
    select case when ${seesAllSql(tx)} then coalesce(sum(k.live), 0) >= least(2, cardinality(d.sides)) and count(*) filter (where k.live > 0) >= least(2, (select count(distinct s) from unnest(d.sides) s))
      else cardinality(d.sides) - coalesce(sum(k.places - k.live), 0) >= least(2, cardinality(d.sides)) and (select count(distinct s) from unnest(d.sides) s) - count(*) filter (where k.live = 0) >= least(2, (select count(distinct s) from unnest(d.sides) s)) end
    from (select count(*) as places, count(*) filter (where ${liveSql(tx, projectId)}) as live from drift_difference_places x where x.org_id = d.org_id and x.difference_id = d.id group by x.kind) k))`

const isIds = (people: readonly string[] | Fragment): people is readonly string[] => Array.isArray(people)

/** Who is asked first about `d`: whom somebody asked, while they are of the organisation, else who looks after it. */
export const firstSql = (tx: OrgTx): Fragment =>
  tx.fragment`(case when d.state = 'asked' and exists (select 1 from memberships m where m.org_id = d.org_id and m.user_id = d.asked_user_id) then d.asked_user_id else d.responsible_user_id end)`

/** Whether `d` waits for one of these people, once it waits: who is asked first, and those who were asked too (DFT-5). `people`: their ids, or an array of them in SQL. */
export const waitsForSql = (tx: OrgTx, people: readonly string[] | Fragment): Fragment => {
  const ids = isIds(people) ? tx.fragment`${uuidArray(people)}::uuid[]` : people
  return tx.fragment`coalesce(${firstSql(tx)} = any(${ids}) or exists (select 1 from drift_difference_asks a where a.org_id = d.org_id and a.difference_id = d.id and a.user_id = any(${ids})), false)`
}

/**
 * One difference of a project by its number. `lock`: its row locked until the transaction ends. Who needs more than that takes, before it, the
 * agent's job, the documents and the work items that it will change: a document that is saved, and an item that goes away, come to their
 * differences next, and two that take these in another order wait for each other.
 */
export async function readDifference(tx: OrgTx, projectId: string, number: number, opts: { lock?: boolean } = {}): Promise<DifferenceRow | null> {
  const [row] = await tx.named('drift.differences.one')<DifferenceRow>`
    select ${COLUMNS(tx)} from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.number = ${number} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}

/** Differences by id, in the order of their ids. */
export async function readRows(tx: OrgTx, ids: readonly string[], opts: { lock?: boolean } = {}): Promise<Map<string, DifferenceRow>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('drift.differences.by_id')<DifferenceRow>`
    select ${COLUMNS(tx)} from drift_differences d where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) order by d.id ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return new Map(rows.map((r) => [r.id, r]))
}
export const lockRows = (tx: OrgTx, ids: readonly string[]): Promise<Map<string, DifferenceRow>> => readRows(tx, ids, { lock: true })

/** Serializes what makes or joins a project's differences; answers the next number and how many nobody decided. */
export async function lockDifferences(tx: OrgTx, projectId: string): Promise<{ next: number; waiting: number }> {
  await tx.named('drift.differences.project_lock')`select pg_advisory_xact_lock(hashtextextended(${`drift_differences:${projectId}`}, 0))`
  const [row] = await tx.named('drift.differences.next')<{ next: number; waiting: number }>`
    select (coalesce(max(number), 0) + 1)::int as next, (count(*) filter (where state in ('open', 'asked')))::int as waiting from drift_differences where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!
}

// ---- its places ----

export interface PlaceRow {
  differenceId: string
  position: number
  kind: DifferencePlaceKind
  documentId: string | null
  specId: string | null
  anchor: string | null
  anchorText: string | null
  repositoryId: string | null
  commit: string | null
  path: string | null
  lineFrom: number | null
  lineTo: number | null
  names: string[]
  shapes: string[]
  says: string | null
  value: string | null
  since: Date | null
  byUserId: string | null
  byName: string | null
  changedAt: Date | null
  goneAt: Date | null
  /** The commit that gave its lines of code the words of now (who-changed.ts); null, or absent for a place that is being written: not known. */
  change?: { commit: string; author: string | null; words: string | null; at: string | null } | null
}

const PLACE_COLUMNS = (tx: OrgTx) => tx.fragment`
  x.difference_id as "differenceId", x.position, x.kind, x.document_id as "documentId", (select t.spec_id from spec_documents t where t.org_id = x.org_id and t.id = x.document_id) as "specId",
  x.anchor, x.anchor_text as "anchorText", x.repository_id as "repositoryId", x.commit_sha as commit, x.path, x.line_from as "lineFrom", x.line_to as "lineTo", x.names, x.shapes, x.says, x.value,
  x.since, x.by_user_id as "byUserId", x.by_name as "byName", x.changed_at as "changedAt", x.gone_at as "goneAt",
  case when x.change_commit is not null and x.change_for = md5(x.says) then json_build_object('commit', x.change_commit, 'author', x.change_author, 'words', x.change_words, 'at', x.change_at) end as change`

/** The places of these differences, in their order. */
export async function placesOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, PlaceRow[]>> {
  const out = new Map<string, PlaceRow[]>()
  if (ids.length === 0) return out
  const rows = await tx.named('drift.differences.places')<PlaceRow>`
    select ${PLACE_COLUMNS(tx)} from drift_difference_places x where x.org_id = ${tx.orgId} and x.difference_id = any(${uuidArray(ids)}::uuid[]) order by x.difference_id, x.position`
  for (const row of rows) out.set(row.differenceId, [...(out.get(row.differenceId) ?? []), row])
  return out
}

export const keyOf = (p: Omit<PlaceRow, 'differenceId' | 'position'>): DifferencePlaceKey => ({
  kind: p.kind,
  documentId: p.documentId,
  specId: p.specId,
  anchor: p.anchor,
  repositoryId: p.repositoryId,
  path: p.path,
  // what was kept before a way to give a name was known has none yet
  code: { names: p.kind === 'code' && p.names.length === 0 && p.says ? codeIdentity(p.says, { value: p.value }).names : p.names, shapes: p.shapes },
  value: p.value,
})

type NewPlace = Omit<PlaceRow, 'differenceId' | 'position' | 'specId'>

/** Whether the marks on the other documents (marks.ts) would say something else of a place now. */
export const isShownOtherwise = (was: NewPlace, now: NewPlace): boolean =>
  was.says !== now.says || was.value !== now.value || was.path !== now.path || was.lineFrom !== now.lineFrom || was.lineTo !== now.lineTo || was.anchor !== now.anchor || (was.goneAt === null) !== (now.goneAt === null)

/**
 * Writes the places of a difference: each of `was` as it is now, where it is, and new ones after them. One that is the same
 * object is not written, so that nothing asks for the lock of a document that the caller did not take first. Answers their positions.
 */
export async function writePlaces(tx: OrgTx, difference: { id: string; projectId: string }, was: readonly PlaceRow[], places: readonly NewPlace[]): Promise<number[]> {
  // the places of a document that was deleted for good left theirs free
  const last = Math.max(0, ...was.map((p) => p.position))
  const free = Array.from({ length: DIFFERENCE_LIMITS.places }, (_, i) => i + 1).filter((n) => !was.some((p) => p.position === n))
  const after = [...free.filter((n) => n > last), ...free.filter((n) => n < last)]
  const positions: number[] = []
  for (const [i, p] of places.entries()) {
    const known = was[i]
    const position = known?.position ?? after.shift()!
    positions.push(position)
    if (p === known) continue
    if (known) {
      await tx.named('drift.differences.places_change')`
        update drift_difference_places set anchor = ${p.anchor}, anchor_text = ${p.anchorText}, commit_sha = ${p.commit}, path = ${p.path}, line_from = ${p.lineFrom}, line_to = ${p.lineTo}, names = ${textArray(tx, p.names)}, shapes = ${textArray(tx, p.shapes)},
          says = ${p.says}, value = ${p.value}, since = ${p.since}, by_user_id = ${p.byUserId}, by_name = ${p.byName}, changed_at = ${p.changedAt}, gone_at = ${p.goneAt}
        where org_id = ${tx.orgId} and difference_id = ${difference.id} and position = ${position}`
      continue
    }
    await tx.named('drift.differences.places_add')`
      insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, anchor_text, repository_id, commit_sha, path, line_from, line_to, names, shapes, says, value, since, by_user_id, by_name, changed_at, gone_at)
      values (${tx.orgId}, ${difference.projectId}, ${difference.id}, ${position}, ${p.kind}, ${p.documentId}, ${p.anchor}, ${p.anchorText}, ${p.repositoryId}, ${p.commit}, ${p.path}, ${p.lineFrom}, ${p.lineTo},
        ${textArray(tx, p.names)}, ${textArray(tx, p.shapes)}, ${p.says}, ${p.value}, ${p.since}, ${p.byUserId}, ${p.byName}, ${p.changedAt}, ${p.goneAt})`
  }
  return positions
}

// ---- who found it ----

export interface FindingRow {
  differenceId: string
  by: DifferenceFinder
  at: Date
  person: string | null
  prNumber: number | null
  commit: string | null
}

/** The newest findings of these differences, `DIFFERENCE_LIMITS.findings` of each. */
export async function findingsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, FindingRow[]>> {
  const out = new Map<string, FindingRow[]>()
  if (ids.length === 0) return out
  const rows = await tx.named('drift.differences.findings')<FindingRow>`
    select f.difference_id as "differenceId", f.found_by as by, f.found_at as at, (select left(u.display_name, 200) from users u where u.id = f.user_id) as person, f.pr_number as "prNumber", f.commit_sha as commit
    from (select g.*, row_number() over (partition by g.difference_id order by g.found_at desc, g.id desc) as nth from drift_difference_findings g
          where g.org_id = ${tx.orgId} and g.difference_id = any(${uuidArray(ids)}::uuid[])) f
    where f.nth <= ${DIFFERENCE_LIMITS.findings} order by f.difference_id, f.found_at desc, f.id desc`
  for (const row of rows) out.set(row.differenceId, [...(out.get(row.differenceId) ?? []), row])
  return out
}

// ---- who was asked too ----

export interface AskRow {
  differenceId: string
  userId: string
  why: DifferenceAskedTooWhy
  at: Date
  toldAt: Date | null
}

/** Those who were asked about these differences too, the first one first. */
export async function asksOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, AskRow[]>> {
  if (ids.length === 0) return new Map()
  return Map.groupBy(
    await tx.named('drift.differences.asks')<AskRow>`
      select a.difference_id as "differenceId", a.user_id as "userId", a.why, a.asked_at as at, a.told_at as "toldAt" from drift_difference_asks a
      where a.org_id = ${tx.orgId} and a.difference_id = any(${uuidArray(ids)}::uuid[]) order by a.asked_at, a.why desc, a.user_id`,
    (r) => r.differenceId,
  )
}

// ---- the list and the counts ----

const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
const encodeCursor = (row: { moment: string; number: number }) => Buffer.from(`d.${row.moment}.${row.number}`, 'utf8').toString('base64url')
function decodeCursor(cursor: string | undefined): { since: string; number: number } | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,60}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^d\.(\d{1,15}|.+Z)\.([1-9]\d{0,8})$/.exec(text)
  // an earlier release wrote the milliseconds of the moment
  const since = m && /^\d{1,14}$/.test(m[1]!) ? new Date(Number(m[1])).toISOString() : m?.[1]
  if (!m || !isMoment(since)) throw badCursor()
  return { since, number: Number(m[2]) }
}

export type DifferenceFilter = z.output<typeof ListDifferencesQuery>

const stateSql = (tx: OrgTx, projectId: string, state: DifferenceFilter['state']): Fragment => {
  if (state === 'waiting') return waitsSql(tx, projectId)
  if (state === 'all') return tx.fragment`true`
  if (state === 'decided') return tx.fragment`(d.state in (${DECIDED_DIFFERENCE_STATES[0]}, ${DECIDED_DIFFERENCE_STATES[1]}, ${DECIDED_DIFFERENCE_STATES[2]}) and not d.before_merge)`
  return tx.fragment`(d.state = ${state} and not d.before_merge)`
}

/**
 * Those that a check found first between two times, never one that only a person wrote down, nor one that turned out to be another: as the
 * page of the automations counts them (automations/overview.ts).
 */
const foundSql = (tx: OrgTx, found: { from: Date; to: Date }): Fragment => tx.fragment`(d.created_at >= ${found.from} and d.created_at < ${found.to} and d.ended_why is distinct from 'same'
  and exists (select 1 from drift_difference_findings f where f.org_id = d.org_id and f.difference_id = d.id and f.found_by in ('automation', 'pull_request')))`

/** Words that all stand in a difference, and the repositories whose code the reader may open (null: all of them). */
export interface DifferenceSearch {
  words: string
  repositories: ReadonlySet<string> | null
}
/** Only in what the reader sees of it: a side in another part of the project is in no row they read, and code that they may not open is left out here. */
const saysSql = (tx: OrgTx, { words, repositories }: DifferenceSearch): Fragment => {
  return holdsWords(tx, tx.fragment`concat_ws(' ', d.question, '#' || d.number, (
    select string_agg(concat_ws(' ', x.value, x.says, x.anchor, x.anchor_text, x.path, t.title, t.name, s.title), ' ') from drift_difference_places x
      left join spec_documents t on t.org_id = x.org_id and t.id = x.document_id and t.deleted_at is null left join specs s on s.org_id = t.org_id and s.id = t.spec_id and s.deleted_at is null
    where x.org_id = d.org_id and x.difference_id = d.id and (x.kind <> 'code' or ${repositories === null ? tx.fragment`true` : tx.fragment`x.repository_id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: [...repositories] }}::jsonb) -> 'v') as v))`})
  ))`, words)
}

interface ListFilter extends DifferenceFilter {
  found?: { from: Date; to: Date } | undefined
  search?: DifferenceSearch | undefined
}

/** A page of a project's differences, the newest first, and with a search how many there are of them. `me`: whose `mine=true` asks for, the reader and the people they stand in for (SGN-8). */
export async function listDifferences(tx: OrgTx, projectId: string, query: ListFilter, me: readonly string[]): Promise<{ rows: DifferenceRow[]; nextCursor: string | null; matching: number | null }> {
  const after = decodeCursor(query.cursor)
  const mine = query.mine === 'true'
  const place = (which: Fragment) => tx.fragment`exists (select 1 from drift_difference_places x where x.org_id = d.org_id and x.difference_id = d.id and ${which})`
  const isAsked = tx.fragment`d.org_id = ${tx.orgId} and d.project_id = ${projectId}
      and ${query.pullRequest === undefined ? tx.fragment`true` : tx.fragment`(d.pr_number = ${query.pullRequest} or exists (select 1 from drift_difference_findings f where f.org_id = d.org_id and f.difference_id = d.id and f.pr_number = ${query.pullRequest}))`}
      and ${query.documentId === undefined ? tx.fragment`true` : place(tx.fragment`x.document_id = ${query.documentId}`)}
      and ${query.repositoryId === undefined ? tx.fragment`true` : place(tx.fragment`x.repository_id = ${query.repositoryId}`)}
      and ${query.found ? foundSql(tx, query.found) : tx.fragment`true`}
      and ${mine ? tx.fragment`${waitsForSql(tx, me)} and ${waitsSql(tx, projectId)}` : tx.fragment`true`}
      and ${mine && query.state === 'waiting' ? tx.fragment`true` : stateSql(tx, projectId, query.state)}
      and ${query.search ? saysSql(tx, query.search) : tx.fragment`true`}`
  const rows = await tx.named('drift.differences.list')<DifferenceRow & { moment: string }>`
    select ${COLUMNS(tx)}, ${momentOf(tx, tx.fragment`d.since`)} as moment from drift_differences d
    where ${isAsked} and ${after ? tx.fragment`(d.since, d.number) < (${after.since}::timestamptz, ${after.number}::int)` : tx.fragment`true`}
    order by d.since desc, d.number desc limit ${query.limit + 1}`
  const page = rows.slice(0, query.limit)
  const last = page[page.length - 1]
  const isWhole = !after && rows.length <= query.limit
  const [all] = query.search && !isWhole ? await tx.named('drift.differences.matching')<{ n: number }>`select count(*)::int as n from drift_differences d where ${isAsked}` : []
  return { rows: page, nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null, matching: query.search ? (all?.n ?? rows.length) : null }
}

/** Which of these differences wait, and which of them for one of `me`. */
export async function waitingOf(tx: OrgTx, projectId: string, ids: readonly string[], me: readonly string[]): Promise<Map<string, { mine: boolean }>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('drift.differences.waiting')<{ id: string; mine: boolean }>`
    select d.id, ${waitsForSql(tx, me)} as mine from drift_differences d where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and ${waitsSql(tx, projectId)}`
  return new Map(rows.map((r) => [r.id, { mine: r.mine }]))
}

/** How many differences wait, were decided and are gone, and how many wait in each document. */
export async function countDifferences(tx: OrgTx, projectId: string, me: readonly string[]): Promise<{ mine: number; waiting: number; decided: number; codeWrong: number; textWrong: number; gone: number; documents: Array<{ documentId: string; waiting: number }> }> {
  const [row] = await tx.named('drift.differences.counts')<{ mine: number; waiting: number; decided: number; codeWrong: number; textWrong: number; gone: number; documents: Array<{ documentId: string; waiting: number }> }>`
    with n as materialized (
      select d.id, d.state, ${waitsForSql(tx, me)} as mine, ${waitsSql(tx, projectId)} as waits from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and not d.before_merge)
    select (count(*) filter (where n.waits and n.mine))::int as mine, (count(*) filter (where n.waits))::int as waiting, (count(*) filter (where n.state in ('code_wrong', 'text_wrong', 'not_a_difference')))::int as decided,
      (count(*) filter (where n.state = 'code_wrong'))::int as "codeWrong", (count(*) filter (where n.state = 'text_wrong'))::int as "textWrong",
      (count(*) filter (where n.state = 'gone'))::int as gone,
      (select coalesce(jsonb_agg(jsonb_build_object('documentId', b.document_id, 'waiting', b.waiting) order by b.waiting desc, b.document_id), '[]')
       from (select x.document_id, count(distinct x.difference_id)::int as waiting from n w join drift_difference_places x on x.org_id = ${tx.orgId} and x.difference_id = w.id
             where w.waits and x.document_id is not null and ${liveSql(tx, projectId)} group by x.document_id order by count(distinct x.difference_id) desc, x.document_id limit ${DIFFERENCE_LIMITS.documents}) b) as documents
    from n`
  return row!
}

// ---- the work items that change the code ----

export async function itemsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, NonNullable<Difference['item']>>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('drift.differences.items')<NonNullable<Difference['item']>>`
    select i.id, p.key || '-' || i.number as key, i.title, i.status from work_items i join spec_projects p on p.org_id = i.org_id and p.id = i.project_id
    where i.org_id = ${tx.orgId} and i.id = any(${uuidArray([...new Set(ids)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}
