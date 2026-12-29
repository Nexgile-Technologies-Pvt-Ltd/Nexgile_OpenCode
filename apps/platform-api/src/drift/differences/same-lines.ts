/**
 * QAL-2: one mistake of the code is one piece of work, however often somebody decided that the code is wrong (docs/specs/drift-checks.md,
 * "What follows from an answer"). Before an answer makes a bug, this looks for what is there for the same lines:
 *
 * - **The work item of another difference** that was answered in the same way: the same lines beside another passage, or the same passage
 *   beside another place that holds the same wrong value. One who puts the code right puts both right.
 * - **The bug of a decision** about a rule that rests on these lines ("Fix the code" at an open point, "The handbook is right"), as long as
 *   what was decided there is what this answer says is right. A bug is planned in a work item, so both end together.
 *
 * Both sides have to say their value: of lines that differ in some other way nobody can tell whether it is the same mistake, and a second bug
 * is better than one that hides another. Reads only; work.ts writes.
 */
import type { OrgTx } from '@nexgile/db'
import { testBugKey } from '@nexgile/platform-client'
import { CODE_EVIDENCE_MIN_SIGNS, codeSigns } from '@nexgile/spec-model/code-evidence'
import { differIn, holdsValue, sameCode, sidesAgree } from '@nexgile/spec-model/differences'
import { evidenceOf } from '../../specs/open-points/behaviour-rows.ts'
import { placesOfPoints } from '../../specs/open-points/oddity-rows.ts'
import { rulesOfNow } from '../../specs/rule-certainty.ts'
import { codeRepositories } from '../../specs/rule-evidence/check.ts'
import { readItemsByIds, type WorkItemRow } from '../../specs/work-items/records.ts'
import { otherPlacesOf, rightPlaceOf } from './sides.ts'
import { placesOf, textArray, type DifferenceRow, type PlaceRow } from './store.ts'

/** Of so many answers and bugs about the same files the oldest are looked at. */
const LOOKED_AT = 50

/** What an answer that the code is wrong says: which passage is right, and which places of the code are not. */
export interface Mistake {
  projectId: string
  right: PlaceRow | null
  code: PlaceRow[]
}
export const mistakeOf = (row: Pick<DifferenceRow, 'projectId'>, places: readonly PlaceRow[], right: PlaceRow | null): Mistake => ({ projectId: row.projectId, right, code: right ? otherPlacesOf(right, places, 'code') : [] })

const isOnePassage = (a: PlaceRow, b: PlaceRow): boolean => a.documentId !== null && a.documentId === b.documentId && a.anchor === b.anchor

/** Whether whoever repairs the one has repaired the other. */
export function isOneMistake(a: Mistake, b: Mistake): boolean {
  if (!a.right || !b.right) return false
  const saying = (p: PlaceRow) => ({ says: '', value: p.value })
  const about = differIn([a.right, ...a.code, b.right, ...b.code].map(saying))
  const isOneValue = (x: PlaceRow, y: PlaceRow) => sidesAgree([saying(x), saying(y)], about) === true
  if (!isOneValue(a.right, b.right)) return false
  const onePassage = isOnePassage(a.right, b.right)
  return a.code.some((x) => b.code.some((y) => x.repositoryId === y.repositoryId && isOneValue(x, y) && (onePassage || (x.path === y.path && sameCode(x, y)))))
}

const isOpen = (item: WorkItemRow | undefined, projectId: string): item is WorkItemRow => item !== undefined && item.projectId === projectId && item.status !== 'done' && item.status !== 'canceled'

/** The unfinished work item of another difference about the same mistake, and that one's number. */
async function itemOfOther(tx: OrgTx, own: { id: string }, mistake: Mistake): Promise<{ item: WorkItemRow; difference: number } | null> {
  const { right, code, projectId } = mistake
  if (!right?.value || code.length === 0) return null
  const rows = await tx.named('drift.differences.same_mistake')<{ id: string; number: number; rightPosition: number | null; itemId: string }>`
    select d.id, d.number, d.right_position as "rightPosition", d.work_item_id as "itemId" from drift_differences d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id <> ${own.id} and d.state = 'code_wrong' and not d.before_merge and d.work_item_id is not null
      and exists (select 1 from drift_difference_places x where x.org_id = d.org_id and x.difference_id = d.id
        and (x.path = any(${textArray(tx, code.flatMap((p) => p.path ?? []))}) or (x.document_id = ${right.documentId}::uuid and x.anchor = ${right.anchor})))
    order by d.number limit ${LOOKED_AT}`
  if (rows.length === 0) return null
  const places = await placesOf(tx, rows.map((r) => r.id))
  const items = new Map((await readItemsByIds(tx, rows.map((r) => r.itemId))).map((i) => [i.id, i]))
  for (const row of rows) {
    const theirs = places.get(row.id) ?? []
    const item = items.get(row.itemId)
    if (isOpen(item, projectId) && isOneMistake(mistake, mistakeOf({ projectId }, theirs, rightPlaceOf({ state: 'code_wrong', rightPosition: row.rightPosition }, theirs)))) return { item, difference: row.number }
  }
  return null
}

export interface DecidedBug {
  id: string
  key: string
  /** The open point where it was decided; null for a decision about an old document. */
  openPoint: number | null
}

interface DecidedRow {
  id: string
  number: number
  words: string
  ruleId: string | null
  pointId: string | null
  openPoint: number | null
}

/** Of a rule's or an oddity's lines: the project's connection, the file, and what stands there. */
interface Lines {
  connection: string | null
  paths: Array<string | null>
  text: string | null
}

/** The bugs that nobody resolved yet and that a decision filed for these lines, the oldest first. */
async function bugsOfDecisions(tx: OrgTx, { projectId, right, code }: Mistake): Promise<DecidedBug[]> {
  if (!right?.value) return []
  const paths = textArray(tx, code.flatMap((p) => p.path ?? []))
  const rows = await tx.named('drift.differences.decided_bugs')<DecidedRow>`
    with decided as (
      select p.bug_id, p.rule_id, p.id as point_id, p.number, p.decision as words from open_points p
      where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state = 'decided' and p.verdict = 'fix' and p.bug_id is not null
      union all
      select s.bug_id, s.rule_id, null, null, null from old_spec_decisions s
      where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.outcome = 'handbook' and s.bug_id is not null and s.rule_id is not null
    )
    select b.id, b.number, coalesce(x.words, b.title || E'\\n' || b.description) as words, x.rule_id as "ruleId", x.point_id as "pointId", x.number as "openPoint"
    from decided x join test_bugs b on b.org_id = ${tx.orgId} and b.id = x.bug_id
    where b.deleted_at is null and b.status in ('unresolved', 'planned') and (
      exists (select 1 from open_point_code c where c.org_id = b.org_id and c.point_id = x.point_id and c.path = any(${paths}))
      or exists (select 1 from feature_rules g join requirement_sources s on s.org_id = g.org_id and s.document_id = g.document_id and s.kind = 'code' and s.removed_at is null
          join requirement_source_code c on c.org_id = s.org_id and c.source_id = s.id
        where g.org_id = b.org_id and g.id = x.rule_id and (c.path = any(${paths}) or c.now_path = any(${paths}))))
    order by b.number, x.number nulls last limit ${LOOKED_AT}`
  // what was decided there is what is right here
  const alike = rows.filter((r) => holdsValue(r.words, right.value!))
  if (alike.length === 0) return []
  const evidence = await evidenceOf(tx, [...(await rulesOfNow(tx, alike.flatMap((r) => r.ruleId ?? []))).values()])
  const oddities = await placesOfPoints(tx, alike.flatMap((r) => r.pointId ?? []))
  const connections = new Map((await codeRepositories(tx, projectId)).map((r) => [r.gitRepositoryId, r.id]))
  const linesOf = (r: DecidedRow): Lines[] => [
    ...(evidence.get(r.ruleId ?? '') ?? []).map((c) => ({ connection: c.repositoryId, paths: [c.path, c.now?.path ?? null], text: c.now?.text ?? c.text })),
    ...(oddities.get(r.pointId ?? '') ?? []).map((c) => ({ connection: c.repositoryId, paths: [c.path], text: c.text })),
  ]
  const isAbout = (at: Lines) =>
    code.some((p) => at.connection !== null && at.connection === connections.get(p.repositoryId ?? '') && at.paths.includes(p.path) && areOneInAnother(p.says, at.text))
  const out = new Map<string, DecidedBug>()
  for (const r of alike) if (!out.has(r.id) && linesOf(r).some(isAbout)) out.set(r.id, { id: r.id, key: testBugKey(r.number), openPoint: r.openPoint })
  return [...out.values()]
}

/** A rule rests on a whole routine as often as on one line of it. */
function areOneInAnother(a: string | null, b: string | null): boolean {
  const [x, y] = [codeSigns(a ?? ''), codeSigns(b ?? '')]
  return Math.min(x.length, y.length) >= CODE_EVIDENCE_MIN_SIGNS && (x.includes(y) || y.includes(x))
}

export interface OnSameLines {
  /** The unfinished work item that is about this mistake already. */
  item: WorkItemRow | null
  /** The other difference it belongs to; null for the work item of a bug. */
  difference: number | null
  bugs: DecidedBug[]
}

/** What there is already for the mistake that this difference is about. */
export async function onSameLines(tx: OrgTx, own: { id: string }, mistake: Mistake): Promise<OnSameLines> {
  const bugs = await bugsOfDecisions(tx, mistake)
  const other = await itemOfOther(tx, own, mistake)
  if (other || bugs.length === 0) return { item: other?.item ?? null, difference: other?.difference ?? null, bugs }
  const ids = await tx.named('drift.differences.items_of_bugs')<{ id: string }>`
    select l.work_item_id as id from test_bug_work_items l where l.org_id = ${tx.orgId} and l.bug_id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: bugs.map((b) => b.id) }}::jsonb) -> 'v') as v))
    order by l.linked_at, l.work_item_id limit ${LOOKED_AT}`
  const items = await readItemsByIds(tx, ids.map((r) => r.id))
  return { item: ids.map((r) => items.find((i) => i.id === r.id)).find((i) => isOpen(i, mistake.projectId)) ?? null, difference: null, bugs }
}

/** The differences whose answer is that the code is wrong and whose unfinished work item is about the mistake that this bug was filed for. */
export async function itemsForBug(tx: OrgTx, projectId: string, bugId: string): Promise<WorkItemRow[]> {
  const [bug] = await tx.named('drift.differences.bug_of_decision')<{ id: string }>`
    select b.id from test_bugs b where b.org_id = ${tx.orgId} and b.id = ${bugId} and b.project_id = ${projectId} and b.deleted_at is null and b.status in ('unresolved', 'planned')
      and (exists (select 1 from open_points p where p.org_id = b.org_id and p.bug_id = b.id) or exists (select 1 from old_spec_decisions s where s.org_id = b.org_id and s.bug_id = b.id))`
  if (!bug) return []
  const rows = await tx.named('drift.differences.with_work')<{ id: string; rightPosition: number | null; itemId: string }>`
    select id, right_position as "rightPosition", work_item_id as "itemId" from drift_differences
    where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'code_wrong' and not before_merge and work_item_id is not null order by number desc limit ${LOOKED_AT}`
  if (rows.length === 0) return []
  const places = await placesOf(tx, rows.map((r) => r.id))
  const items = new Map((await readItemsByIds(tx, rows.map((r) => r.itemId))).map((i) => [i.id, i]))
  const out = new Map<string, WorkItemRow>()
  for (const row of rows) {
    const item = items.get(row.itemId)
    if (!isOpen(item, projectId) || out.has(item.id)) continue
    const own = places.get(row.id) ?? []
    const mistake = mistakeOf({ projectId }, own, rightPlaceOf({ state: 'code_wrong', rightPosition: row.rightPosition }, own))
    if ((await bugsOfDecisions(tx, mistake)).some((b) => b.id === bugId)) out.set(item.id, item)
  }
  return [...out.values()]
}
