/**
 * The controls of a list as the API answers them for a project (SCP-7): the state of each, worked out when it is asked
 * (`chain.ts`), and for the controls of the page also what it comes from. The states of all controls are read each time,
 * since the counts are of all of them; the names of tests and proofs only for the page.
 */
import type { OrgTx } from '@nexgile/db'
import { CONTROL_GAP_REASONS, CONTROL_LIMITS, CONTROL_STATES, type Control, type ControlCounts, type ControlGaps, type ControlPage, type ControlProof, type ControlQuery, type ControlRequirement, type ControlState, type ControlTest } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { readyAttachmentsOf } from '../attachments.ts'
import { cursorOf, demandsJson, readCursor, readDemands, type DemandRow, type ListRow } from '../demands/store.ts'
import { mayReadTests, type ConnectedReader } from '../feature-connected.ts'
import { CONTROL_DEMANDS, IS_LIVE_DOCUMENT, loadControls, PROOF_IS_THERE, type ChainControl, type ChainRequirement } from './chain.ts'
import { isFailed, isProved } from './state.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

/** The controls of a list are asked for a list of the kind `regulation` only. */
export function requireControls(list: Pick<ListRow, 'kind'>): void {
  if (list.kind !== 'regulation') throw new ApiError('conflict', 'This list is not a regulation: only its controls have a state that is worked out.', { details: { reason: 'not_a_regulation' } })
}

const uuids = (ids: Iterable<string>) => `{${[...new Set(ids)].join(',')}}`

export function countStates(controls: Iterable<{ state: ControlState }>): ControlCounts {
  const counts = Object.fromEntries(CONTROL_STATES.map((s) => [s, 0])) as ControlCounts
  for (const c of controls) counts[c.state]++
  return counts
}

/** A control that is relevant and not proved. */
const isGap = (c: { state: ControlState }): boolean => c.state !== 'covered_proved' && c.state !== 'not_relevant'

function countGaps(controls: Iterable<Pick<ChainControl, 'state' | 'reasons'>>): ControlGaps {
  const gaps = Object.fromEntries(CONTROL_GAP_REASONS.map((r) => [r, 0])) as ControlGaps
  for (const c of controls) if (isGap(c)) for (const r of c.reasons) if (r !== 'organisation') gaps[r]++
  return gaps
}

/** Whether a query asks for a control; `found` are the ones its words and its owner find (`foundControls`). */
export const asksFor = ({ view, state, reason }: Pick<ControlQuery, 'view' | 'state' | 'reason'>, found: ReadonlySet<string> | null) => (c: Pick<ChainControl, 'demandId' | 'state' | 'reasons'>): boolean =>
  (found?.has(c.demandId) ?? true) && (view !== 'gaps' || isGap(c)) && (!state || c.state === state) && (!reason || c.reasons.includes(reason))

/** The part of a list that a page begins after its cursor. */
export function pageOf<T extends { position: number; demandId: string }>(rows: readonly T[], { limit, cursor }: Pick<ControlQuery, 'limit' | 'cursor'>): { items: T[]; total: number; nextCursor: string | null } {
  const after = cursor === undefined ? null : readCursor(cursor)
  const rest = after === null ? rows : rows.filter((r) => r.position > after.position || (r.position === after.position && r.demandId > after.id))
  const items = rest.slice(0, limit)
  const last = items.at(-1)
  return { items, total: rows.length, nextCursor: rest.length > limit && last ? cursorOf({ position: last.position, id: last.demandId }) : null }
}

/** The controls that the words and the owner of a query find; null when it asks for neither. */
export async function foundControls(tx: OrgTx, list: Pick<ListRow, 'id' | 'projectId'>, { q, ownerUserId, demandId }: Pick<ControlQuery, 'q' | 'ownerUserId' | 'demandId'>): Promise<Set<string> | null> {
  if (!q && !ownerUserId && !demandId) return null
  const none = tx.fragment``
  const rows = await tx.named('specs.controls.found')<{ id: string }>`
    select d.id from demands d left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = ${list.projectId}
    where d.org_id = ${tx.orgId} and d.list_id = ${list.id} and ${CONTROL_DEMANDS(tx)}
      ${demandId ? tx.fragment`and d.id = ${demandId}` : none}
      ${ownerUserId ? tx.fragment`and a.owner_user_id = ${ownerUserId}` : none}
      ${q ? tx.fragment`and ${holdsWords(tx, tx.fragment`concat_ws(' ', d.number, d.title, d.body)`, q)}` : none}`
  return new Set(rows.map((r) => r.id))
}

/** One page of a list's controls in the order of the source, with how many are in each state. */
export async function controlPage(tx: OrgTx, reader: ConnectedReader, list: ListRow, query: ControlQuery, at: { today: string; enabled: boolean }): Promise<ControlPage> {
  requireControls(list)
  const all = [...(await loadControls(tx, { listId: list.id, projectIds: [list.projectId] }, at.today)).get(list.projectId)!.values()]
  const found = await foundControls(tx, list, query)
  const page = pageOf(all.filter(asksFor(query, found)), query)
  return { enabled: at.enabled, counts: countStates(all), gaps: countGaps(all), ...page, items: await controlsJson(tx, reader, list, page.items, at.today) }
}

/** Every control of a list in the order of the source, some at a time, with all of their tests (`frozen.ts`). */
export async function* wholeList(tx: OrgTx, list: ListRow, today: string, size: number): AsyncGenerator<Control[]> {
  const all = [...(await loadControls(tx, { listId: list.id, projectIds: [list.projectId] }, today)).get(list.projectId)!.values()]
  for (let at = 0; at < all.length; at += size) yield await controlsJson(tx, null, list, all.slice(at, at + size), today)
}

/** One control as it stands now; 404 for a demand that is none. */
export async function oneControl(tx: OrgTx, reader: ConnectedReader, list: ListRow, demandId: string, today: string): Promise<Control> {
  const control = (await loadControls(tx, { listId: list.id, projectIds: [list.projectId], demandIds: [demandId] }, today)).get(list.projectId)!.get(demandId)
  if (!control) throw new ApiError('not_found')
  return (await controlsJson(tx, reader, list, [control], today))[0]!
}

interface ProofRow extends Omit<ControlProof, 'file' | 'document' | 'createdAt' | 'isEnded'> {
  demandId: string
  document: Omit<NonNullable<ControlProof['document']>, 'title'> & { title: string | null } | null
  createdAt: Date
}

/** The proofs of controls in a project, the oldest first. */
async function proofsJson(tx: OrgTx, projectId: string, demandIds: readonly string[], today: string): Promise<Map<string, ControlProof[]>> {
  const rows = await tx.named('specs.controls.proof_rows')<ProofRow>`
    select p.id, p.demand_id as "demandId", p.kind, p.title, p.url, p.good_until::text as "goodUntil", ${PROOF_IS_THERE(tx)} as "isThere", p.revision,
      p.created_by as "createdBy", left(u.display_name, 200) as "createdByName", p.created_at as "createdAt",
      case when x.id is not null then jsonb_build_object('id', x.id, 'kind', x.kind, 'title', left(coalesce(s.title, x.title), 200), 'specSlug', s.slug, 'name', x.name) end as document
    from control_proofs p
    left join users u on u.id = p.created_by
    left join spec_documents x on x.org_id = p.org_id and x.id = p.document_id and ${IS_LIVE_DOCUMENT(tx)}
    left join specs s on s.org_id = x.org_id and s.id = x.spec_id
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.demand_id = any(${uuids(demandIds)}::uuid[]) order by p.created_at, p.id`
  const files = await readyAttachmentsOf(tx, 'control_proof', rows.filter((p) => p.kind === 'file').map((p) => p.id))
  const out = new Map<string, ControlProof[]>()
  for (const { demandId, document, createdAt, ...p } of rows) {
    const proof: ControlProof = { ...p, document: document && { ...document, title: document.title ?? '' }, file: files.get(p.id)?.[0] ?? null, isEnded: p.goodUntil < today, createdAt: createdAt.toISOString() }
    out.set(demandId, [...(out.get(demandId) ?? []), proof])
  }
  return out
}

/** The names of the test cases of controls; null when the reader may not see the project's tests. Without a reader: all. */
async function testNames(tx: OrgTx, reader: ConnectedReader | null, projectId: string, controls: readonly ChainControl[]): Promise<Map<string, { number: number; title: string }> | null> {
  if (reader !== null && !(await mayReadTests(tx, reader, projectId))) return null
  const ids = controls.flatMap((c) => c.facts.requirements.flatMap((r) => r.tests.map((t) => t.caseId)))
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.controls.case_names')<{ id: string; number: number; title: string }>`select id, number, title from test_cases where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

const WORST_FIRST = ['fail', 'blocked', null, 'pass'] as const

function requirementJson(r: ChainRequirement, names: ReadonlyMap<string, { number: number; title: string }> | null): ControlRequirement {
  const tests = [...r.tests].sort((a, b) => WORST_FIRST.indexOf(a.result) - WORST_FIRST.indexOf(b.result)).slice(0, CONTROL_LIMITS.testsPerRequirement)
  return {
    linkId: r.linkId,
    tested: isFailed(r) ? 'failed' : isProved(r) ? 'passed' : 'open',
    testCases: r.tests.length,
    tests:
      names &&
      tests.flatMap((t): ControlTest[] => {
        const name = names.get(t.caseId)
        return name ? [{ caseId: t.caseId, key: `TC-${name.number}`, title: name.title, result: t.result, resultAt: t.resultAt?.toISOString() ?? null, runId: t.runId }] : []
      }),
  }
}

interface Statement {
  reason: string
  userId: string | null
  name: string | null
  at: Date | null
}

/** Why the organisation says that controls of its list are not relevant for any project, by control. */
export async function organisationsReasons(tx: OrgTx, demandIds: readonly string[]): Promise<Map<string, Statement>> {
  if (demandIds.length === 0) return new Map()
  const rows = await tx.named('specs.controls.organisations_reasons')<Statement & { id: string }>`
    select a.demand_id as id, a.reason, a.state_by as "userId", u.display_name as name, a.state_at as at
    from demand_answers a join demands d on d.org_id = a.org_id and d.id = a.demand_id join demand_lists l on l.org_id = d.org_id and l.id = d.list_id and l.project_id = a.project_id
    left join users u on u.id = a.state_by
    where a.org_id = ${tx.orgId} and a.demand_id = any(${uuids(demandIds)}::uuid[]) and a.state = 'not_a_demand'`
  return new Map(rows.map((r) => [r.id, r]))
}

/** Since when a control is in its state in a project, for the ones where that was seen (`follow.ts`). */
async function sinceOf(tx: OrgTx, projectId: string, controls: readonly ChainControl[]): Promise<Map<string, Date>> {
  const rows = await tx.named('specs.controls.since')<{ id: string; state: ControlState; since: Date }>`
    select demand_id as id, state, since from control_states where org_id = ${tx.orgId} and project_id = ${projectId} and demand_id = any(${uuids(controls.map((c) => c.demandId))}::uuid[])`
  const stateOf = new Map(controls.map((c) => [c.demandId, c.state]))
  return new Map(rows.flatMap((r) => (stateOf.get(r.id) === r.state ? [[r.id, r.since] as const] : [])))
}

function notRelevantJson(c: ChainControl, row: DemandRow, organisations: Statement | undefined): Control['notRelevant'] {
  const by = c.facts.notRelevant
  if (by === null) return null
  const said = by === 'organisation' ? organisations : { reason: row.reason ?? '', userId: row.stateBy, name: row.stateByName, at: row.stateAt }
  return { by, reason: said?.reason ?? '', userId: said?.userId ?? null, name: said?.name?.slice(0, 200) ?? null, at: said?.at?.toISOString() ?? null }
}

async function controlsJson(tx: OrgTx, reader: ConnectedReader | null, list: ListRow, controls: readonly ChainControl[], today: string): Promise<Control[]> {
  if (controls.length === 0) return []
  const { projectId } = list
  const ids = controls.map((c) => c.demandId)
  const rows = await readDemands(tx, list, ids)
  const demands = new Map((await demandsJson(tx, projectId, rows)).map((d) => [d.id, d]))
  const rowOf = new Map(rows.map((r) => [r.id, r]))
  const proofs = await proofsJson(tx, projectId, ids, today)
  const names = await testNames(tx, reader, projectId, controls)
  const since = await sinceOf(tx, projectId, controls)
  const organisations = await organisationsReasons(tx, controls.filter((c) => c.facts.notRelevant === 'organisation').map((c) => c.demandId))
  return controls.map((c) => ({
    demand: demands.get(c.demandId)!,
    state: c.state,
    reasons: c.reasons,
    since: since.get(c.demandId)?.toISOString() ?? null,
    notRelevant: notRelevantJson(c, rowOf.get(c.demandId)!, organisations.get(c.demandId)),
    requirements: c.facts.requirements.filter((r) => !r.isGone).map((r) => requirementJson(r, names)),
    proofs: proofs.get(c.demandId) ?? [],
  }))
}
