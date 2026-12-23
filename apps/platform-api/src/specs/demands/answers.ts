/**
 * What people decide about demands (SCP-1): whether a found one counts, what changed between two versions of the source,
 * and the project's answer to each.
 */
import type { OrgTx } from '@nexgile/db'
import { DEMAND_LIMITS, type ChangeDemandsBody, type ChangeDemandsResult, type CreateDemandBody, type DemandState, type UpdateDemandBody } from '@nexgile/platform-client'
import { demandFinder } from '@nexgile/spec-model/demands'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { ADDED_POSITION, countDemands, keysOf, POSITIONS_PER_SECTION } from './finds.ts'
import { DemandsRefused, sectionReader } from './source.ts'
import { acceptedRequirements, lockDemands, requireDemand, requireList, sectionRows, uuids, type DemandRow, type ListRow } from './store.ts'

// ── found demands and changes ───────────────────────────────────────────────

/**
 * Accepts or declines what waits. A demand somebody else decided meanwhile is skipped.
 *
 * - A new demand counts, or is no demand (and is not asked again).
 * - Other words replace the old ones, which are kept beside them; the answer stays to be read, but the demand is open
 *   again. Declined, the demand stays as it was.
 * - Another number changes nothing else.
 * - A demand that is gone in the newer version is dropped with its answer, or stays when that is declined.
 * - A declined demand counts after all when somebody accepts it.
 */
export async function decideDemands(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, decision: 'accept' | 'decline', ids: readonly string[]): Promise<{ decided: number; skipped: number }> {
  const list = await requireList(tx, projectId, listId, true)
  const wanted = [...new Set(ids)]
  const rows = (await lockDemands(tx, listId, wanted)).filter((d) => d.pending !== null || (decision === 'accept' && d.status === 'declined'))
  const at = new Date(ctx.now())
  const of = (pending: DemandRow['pending']) => rows.filter((d) => d.pending === pending)
  const idsOf = (demands: readonly DemandRow[]) => uuids(demands.map((d) => d.id))
  const declined = rows.filter((d) => d.pending === null)
  const decided = tx.fragment`pending = null, decided_by = ${actor.userId}, decided_at = ${at}, updated_at = ${at}`
  const change = (name: string) => (list.edition > 1 ? tx.fragment`, change = ${name}, change_edition = ${list.edition}` : tx.fragment``)

  if (of('add').length > 0) {
    const [status, noted] = decision === 'accept' ? ['listed', change('new')] : ['declined', tx.fragment``]
    await tx.named('specs.demands.decide_new')`update demands set status = ${status}, ${decided} ${noted} where org_id = ${tx.orgId} and id = any(${idsOf(of('add'))}::uuid[])`
  }
  if (of('drop').length > 0) {
    // one that stays although the source no longer has it stands with the demands people added
    await tx.named('specs.demands.decide_gone')`
      update demands set ${decided} ${decision === 'accept' ? tx.fragment`, status = 'dropped', change = 'dropped', change_edition = ${list.edition}` : tx.fragment`, edition = ${list.edition}, section_id = null, position = ${ADDED_POSITION}`}
      where org_id = ${tx.orgId} and id = any(${idsOf(of('drop'))}::uuid[])`
  }
  if (declined.length > 0) {
    // one that a version before this one had stands with the demands people added
    await tx.named('specs.demands.take_back')`
      update demands set status = 'listed', ${decided}, position = case when edition = ${list.edition} then position else ${ADDED_POSITION} end, section_id = case when edition = ${list.edition} then section_id end, edition = ${list.edition}
      where org_id = ${tx.orgId} and id = any(${idsOf(declined)}::uuid[])`
  }
  const changes = [...of('change'), ...of('number')]
  if (changes.length > 0) await applyChanges(tx, actor, list, changes, decision, at)
  if (rows.length > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId,
      objectType: 'demand_list',
      objectId: listId,
      ...eventActor(actor),
      meta: actor.meta,
      verb: 'specs.demands.decided',
      data: { project_id: projectId, decision, added: of('add').length + declined.length, changed: changes.length, dropped: of('drop').length },
    })
    await touchProject(tx, projectId, at)
  }
  return { decided: rows.length, skipped: wanted.length - rows.length }
}

/** Puts the words and the number found in the newer version into the demand they are of, or only its place there. */
async function applyChanges(tx: OrgTx, actor: SpecsChangeActor, list: ListRow, found: readonly DemandRow[], decision: 'accept' | 'decline', at: Date): Promise<void> {
  const accepted = decision === 'accept'
  // the found row goes first: a section has the same words with the same number once
  const rows = await tx.named('specs.demands.take_found')<{ id: string }>`delete from demands where org_id = ${tx.orgId} and id = any(${`{${found.map((d) => d.id).join(',')}}`}::uuid[]) returning id`
  if (rows.length === 0) return
  const values = found.map((d) => ({
    id: d.replaces,
    section: d.sectionId,
    position: d.position,
    number: d.number,
    body: d.body,
    ...keysOf(d.number, d.body),
    kind: d.kind,
    heading_path: d.headingPath,
    file: d.fileId,
    version: d.fileVersion,
    row: d.row,
    pending: d.pending,
  }))
  const words = accepted
    ? tx.fragment`, previous_number = d.number, previous_body = d.body, number = r.number, body = r.body, number_key = r."numberKey", text_key = r."textKey", kind = r.kind,
        change = case when r.pending = 'number' then 'renumbered' else 'changed' end, change_edition = ${list.edition}`
    : tx.fragment``
  // a demand that keeps its old words can meet its double in the section: it stands without one then
  const section = accepted
    ? tx.fragment`r.section`
    : tx.fragment`case when not exists (select 1 from demands o where o.org_id = d.org_id and o.list_id = d.list_id and o.id <> d.id and o.number_key = d.number_key and o.text_key = d.text_key) then r.section end`
  await tx.named('specs.demands.apply_changes')`
    update demands d set edition = ${list.edition}, section_id = ${section}, position = r.position, heading_path = array(select jsonb_array_elements_text(r.heading_path)), file_id = r.file, file_version = r.version,
      sheet_row = r.row, decided_by = ${actor.userId}, decided_at = ${at}, updated_at = ${at} ${words}
    from jsonb_to_recordset((${{ rows: values }}::jsonb) -> 'rows') as r(id uuid, section uuid, position int, number text, body text, "numberKey" text, "textKey" text, kind text, heading_path jsonb, file uuid, version int, row int, pending text)
    where d.org_id = ${tx.orgId} and d.id = r.id`
  if (!accepted) return
  // the answer was to other words: it can be read, and somebody says again whether it holds
  const reworded = values.filter((v) => v.pending === 'change').map((v) => v.id)
  if (reworded.length === 0) return
  await tx.named('specs.demands.reopen')`
    update demand_answers set state = 'open', note = 'demand_changed', note_detail = null, reopened_from = null, revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${at}
    where org_id = ${tx.orgId} and demand_id = any(${uuids(reworded.flatMap((id) => id ?? []))}::uuid[]) and (state <> 'open' or reopened_from is not null)`
}

/** A demand a person adds: with a section, its words are looked for there; without one, it was said elsewhere. */
export async function createDemand(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, body: CreateDemandBody): Promise<string> {
  const list = await requireList(tx, projectId, listId, true)
  const max = DEMAND_LIMITS.perList
  if ((await countDemands(tx, list)) >= max) {
    const limit = 'demands_per_list'
    ctx.onLimit?.(limit)
    throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
  }
  const at = new Date(ctx.now())
  const id = Bun.randomUUIDv7()
  const [section] = body.sectionId === null ? [] : await sectionRows(tx, listId, list.edition, { ids: [body.sectionId] })
  if (body.sectionId !== null && !section) throw new ApiError('not_found')
  const source = section ? await sectionReader(tx, actor.userId)(section) : null
  const found = source ? demandFinder(source).find(body.text, body.number) : null
  if (typeof found === 'string') throw new DemandsRefused(found === 'number_not_found' ? 'number_not_found' : 'quote_not_found')
  const number = found ? found.number : body.number
  const text = found ? found.text : body.text
  const { numberKey, textKey } = keysOf(number, text)
  // a later version is compared as a whole first, with what a person adds to it
  const status = section && list.edition > 1 && list.comparedAt === null ? 'found' : 'listed'
  const position = section && found ? section.position * POSITIONS_PER_SECTION + Math.min(found.line, POSITIONS_PER_SECTION - 1) : ADDED_POSITION
  const [row] = await tx.named('specs.demands.insert_added')<{ id: string }>`
    insert into demands (id, org_id, list_id, section_id, edition, position, number, number_key, body, text_key, kind, heading_path, file_id, file_version, sheet_row, status, source, created_by, decided_by, decided_at, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${listId}, ${section?.id ?? null}, ${list.edition}, ${position}, ${number}, ${numberKey}, ${text}, ${textKey}, ${body.kind},
      array(select jsonb_array_elements_text((${{ path: found?.headingPath.slice(-20) ?? [] }}::jsonb) -> 'path')), ${source?.fileId ?? null}, ${source?.fileVersion ?? null}, ${found?.row ?? null}, ${status}, 'person', ${actor.userId}, ${status === 'listed' ? actor.userId : null}, ${status === 'listed' ? at : null}, ${at}, ${at})
    on conflict do nothing returning id`
  if (!row) throw new ApiError('name_taken', 'The section has this demand already.', { details: { reason: 'demand_taken' } })
  await recordSpecsEvent(tx, ctx, { projectId, objectType: 'demand', objectId: id, ...eventActor(actor), meta: actor.meta, verb: 'specs.demand.created', data: { project_id: projectId, list_id: listId } })
  await touchProject(tx, projectId, at)
  return id
}

// ── the project's answer ────────────────────────────────────────────────────

const ANSWER_FIELDS = ['kind', 'state', 'answer', 'reason', 'owner', 'due_on'] as const
type AnswerField = (typeof ANSWER_FIELDS)[number]

interface Answer {
  kind: DemandRow['kind']
  state: DemandState
  answer: string
  reason: string
  owner: string | null
  due_on: string | null
}
const answerOf = (row: DemandRow): Answer => ({ kind: row.kind, state: row.state ?? 'open', answer: row.answer ?? '', reason: row.reason ?? '', owner: row.ownerUserId, due_on: row.dueOn })

/** The answer once `body` is saved, and which fields that changes. */
function changedAnswer(row: DemandRow, body: Omit<UpdateDemandBody, 'revision'>): { now: Answer; next: Answer; fields: AnswerField[] } {
  const now = answerOf(row)
  const next: Answer = {
    kind: body.kind ?? now.kind,
    state: body.state ?? now.state,
    answer: body.answer?.replace(/\r\n?/g, '\n') ?? now.answer,
    reason: body.reason?.replace(/\r\n?/g, '\n') ?? now.reason,
    owner: body.ownerUserId === undefined ? now.owner : body.ownerUserId,
    due_on: body.dueOn === undefined ? now.due_on : body.dueOn,
  }
  return { now, next, fields: ANSWER_FIELDS.filter((f) => now[f] !== next[f]) }
}

/** Why a demand cannot have this state yet; null when it can. `met` rests on a requirement, or on a reason why it needs none. */
function missingReason({ state, reason }: Answer, hasRequirement: boolean): string | null {
  if (reason !== '') return null
  if (state === 'partly_met') return 'Say what is missing.'
  if (state === 'refused') return 'Say why it is refused.'
  return state === 'met' && !hasRequirement ? 'Link a requirement that answers it, or say why it needs none.' : null
}

/** Which of these people are members of the organisation. */
async function membersOf(tx: OrgTx, userIds: ReadonlyArray<string | null | undefined>): Promise<Set<string>> {
  const ids = userIds.filter((id) => typeof id === 'string')
  if (ids.length === 0) return new Set()
  const rows = await tx.named('specs.demands.owner_members')<{ id: string }>`select user_id as id from memberships where org_id = ${tx.orgId} and user_id = any(${uuids(ids)}::uuid[])`
  return new Set(rows.map((r) => r.id))
}
const notAMember = () => new ApiError('validation_failed', 'The person is not a member of the organisation.', { details: [{ path: 'ownerUserId', code: 'custom', message: 'is not a member of the organisation' }] })

/**
 * Stores answers. Why a demand is open again (`note`) is kept beside a new answer, so that an undo shows it as before; it
 * goes when a person opens the demand again themselves.
 */
async function saveAnswers(tx: OrgTx, actor: SpecsChangeActor, projectId: string, answers: ReadonlyArray<{ id: string; next: Answer; fields: readonly AnswerField[] }>, isUndo: boolean, at: Date): Promise<void> {
  if (answers.length === 0) return
  const kinds = answers.filter((a) => a.fields.includes('kind')).map((a) => ({ id: a.id, kind: a.next.kind }))
  if (kinds.length > 0) {
    await tx.named('specs.demands.set_kinds')`
      update demands d set kind = r.kind, updated_at = ${at} from jsonb_to_recordset((${{ v: kinds }}::jsonb) -> 'v') as r(id uuid, kind text) where d.org_id = ${tx.orgId} and d.id = r.id`
  }
  await tx.named('specs.demands.answer')`
    insert into demand_answers as a (org_id, project_id, demand_id, state, answer, reason, owner_user_id, due_on, updated_by, created_at, updated_at)
    select ${tx.orgId}, ${projectId}, r.id, r.state, r.answer, r.reason, r.owner, r.due_on, ${actor.userId}, ${at}, ${at}
    from jsonb_to_recordset((${{ v: answers.map(({ id, next }) => ({ id, ...next })) }}::jsonb) -> 'v') as r(id uuid, state text, answer text, reason text, owner uuid, due_on date)
    on conflict (org_id, project_id, demand_id) do update set state = excluded.state, answer = excluded.answer, reason = excluded.reason, owner_user_id = excluded.owner_user_id, due_on = excluded.due_on,
      note = case when ${isUndo} or excluded.state <> 'open' or a.state = 'open' then a.note end,
      note_detail = case when ${isUndo} or excluded.state <> 'open' or a.state = 'open' then a.note_detail end,
      reopened_from = case when ${isUndo} or excluded.state <> 'open' or a.state = 'open' then a.reopened_from end,
      revision = a.revision + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
}

/**
 * Saves a project's answer to a listed demand. 409 `stale_revision` when it changed since `body.revision`; 400 for a state
 * that needs a reason (or a requirement) and has none. A save that changes nothing writes and records nothing.
 */
export async function updateDemand(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, demandId: string, body: UpdateDemandBody): Promise<void> {
  await requireList(tx, projectId, listId)
  const row = await requireDemand(tx, listId, demandId)
  if (row.status !== 'listed') throw new ApiError('not_found')
  const { now, next, fields } = changedAnswer(row, body)
  if (fields.length === 0) return
  if ((row.revision ?? 0) !== body.revision) throw new ApiError('stale_revision', 'Somebody changed this demand since you opened it: look at it again, then save.', { details: { revision: row.revision ?? 0 } })
  const missing = missingReason(next, (await acceptedRequirements(tx, projectId, [demandId])).has(demandId))
  if (missing) throw new ApiError('validation_failed', missing, { details: [{ path: 'reason', code: 'custom', message: 'is needed for this state' }] })
  if (next.owner !== null && next.owner !== now.owner && !(await membersOf(tx, [next.owner])).has(next.owner)) throw notAMember()
  const at = new Date(ctx.now())
  await saveAnswers(tx, actor, projectId, [{ id: demandId, next, fields }], false, at)
  await recordSpecsEvent(tx, ctx, {
    projectId,
    objectType: 'demand',
    objectId: demandId,
    ...eventActor(actor),
    meta: actor.meta,
    verb: 'specs.demand.updated',
    data: { project_id: projectId, list_id: listId, fields, state: next.state },
  })
  await touchProject(tx, projectId, at)
}

/** A change as the API names its fields. */
const bodyOf = (answer: Answer, fields: readonly AnswerField[]): Omit<UpdateDemandBody, 'revision' | 'answer'> => ({
  ...(fields.includes('kind') ? { kind: answer.kind } : {}),
  ...(fields.includes('state') ? { state: answer.state } : {}),
  ...(fields.includes('reason') ? { reason: answer.reason } : {}),
  ...(fields.includes('owner') ? { ownerUserId: answer.owner } : {}),
  ...(fields.includes('due_on') ? { dueOn: answer.due_on } : {}),
})

/**
 * Changes many demands in one step, and answers what takes it back. One that somebody else changed meanwhile, that lacks a
 * reason, or that is not listed any more is skipped and named; the rest is changed.
 */
export async function changeDemands(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, body: ChangeDemandsBody): Promise<ChangeDemandsResult> {
  await requireList(tx, projectId, listId)
  const wanted = new Map(body.changes.map((c) => [c.demandId, c]))
  const rows = new Map((await lockDemands(tx, listId, [...wanted.keys()])).map((d) => [d.id, d]))
  const answered = await acceptedRequirements(tx, projectId, [...rows.keys()])
  const members = await membersOf(tx, body.changes.map((c) => c.ownerUserId))
  const skipped: ChangeDemandsResult['skipped'] = []
  const changes: Array<{ id: string; now: Answer; next: Answer; fields: AnswerField[]; revision: number }> = []
  for (const [demandId, change] of wanted) {
    const row = rows.get(demandId)
    if (row?.status !== 'listed') {
      skipped.push({ demandId, why: 'not_listed' })
      continue
    }
    const isLeft = typeof change.ownerUserId === 'string' && !members.has(change.ownerUserId)
    if (isLeft && !body.isUndo) throw notAMember()
    // an undo cannot give a demand back to somebody who left the organisation
    const { now, next, fields } = changedAnswer(row, isLeft ? { ...change, ownerUserId: null } : change)
    if (fields.length === 0) continue
    if ((row.revision ?? 0) !== change.revision) skipped.push({ demandId, why: 'stale' })
    else if (missingReason(next, answered.has(demandId))) skipped.push({ demandId, why: 'needs_reason' })
    else changes.push({ id: demandId, now, next, fields, revision: change.revision + 1 })
  }
  const at = new Date(ctx.now())
  await saveAnswers(tx, actor, projectId, changes, body.isUndo, at)
  if (changes.length > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId,
      objectType: 'demand_list',
      objectId: listId,
      ...eventActor(actor),
      meta: actor.meta,
      verb: 'specs.demands.changed',
      data: { project_id: projectId, demands: changes.length, fields: ANSWER_FIELDS.filter((f) => changes.some((c) => c.fields.includes(f))), is_undo: body.isUndo },
    })
    await touchProject(tx, projectId, at)
  }
  return { changed: changes.map(({ id, now, fields, revision }) => ({ demandId: id, revision, ...bodyOf(now, fields) })), skipped }
}
