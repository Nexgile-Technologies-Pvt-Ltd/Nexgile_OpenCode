/**
 * What people decide about demands (SCP-1): whether a found one counts, what changed between two versions of the source,
 * and the project's answer to each; for a clause of a contract (SCP-2) also what it names and whether the customer accepted it.
 */
import type { OrgTx } from '@nexgile/db'
import { DEMAND_LIMITS, type ChangeDemandsBody, type ChangeDemandsResult, type CreateDemandBody, type DemandDecision, type DemandState, type UpdateDemandBody } from '@nexgile/platform-client'
import { demandFinder } from '@nexgile/spec-model/demands'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { ADDED_POSITION, countDemands, keysOf, POSITIONS_PER_SECTION } from './finds.ts'
import { DemandsRefused, sectionReader } from './source.ts'
import { acceptedRequirements, lockDemands, notTheProjects, requireDemand, requireList, requireOwnList, sectionRows, uuids, type DemandRow, type ListRow } from './store.ts'

// ── found demands and changes ───────────────────────────────────────────────

/**
 * Accepts or declines what waits, or takes back declined demands (`restore`). One somebody else decided meanwhile is
 * skipped.
 *
 * - A new demand counts, or is no demand (and is not asked again). The day a contract gives becomes the day of its answer.
 * - Other words replace the old ones, which are kept beside them; the answer stays to be read, but the demand is open
 *   again. Declined, the demand stays as it was. What the newer words of a clause name replaces what the older ones named.
 * - Another number changes nothing else.
 * - A demand that is gone in the newer version is dropped with its answer, or stays when that is declined.
 * - A declined demand that is taken back counts.
 */
export async function decideDemands(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, decision: DemandDecision, ids: readonly string[]): Promise<{ decided: number; skipped: number }> {
  const list = await requireOwnList(tx, projectId, listId)
  const wanted = [...new Set(ids)]
  const rows = (await lockDemands(tx, list, wanted)).filter((d) => (decision === 'restore' ? d.status === 'declined' : d.pending !== null))
  const at = new Date(ctx.now())
  const of = (pending: DemandRow['pending']) => rows.filter((d) => d.pending === pending)
  const idsOf = (demands: readonly DemandRow[]) => uuids(demands.map((d) => d.id))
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
  if (decision === 'restore' && rows.length > 0) {
    // one that a version before this one had stands with the demands people added
    await tx.named('specs.demands.take_back')`
      update demands set status = 'listed', ${decided}, position = case when edition = ${list.edition} then position else ${ADDED_POSITION} end, section_id = case when edition = ${list.edition} then section_id end, edition = ${list.edition}
      where org_id = ${tx.orgId} and id = any(${idsOf(rows)}::uuid[])`
  }
  const counted = decision === 'accept' ? of('add') : decision === 'restore' ? rows : []
  if (counted.some((d) => d.sourceDueOn !== null)) {
    await tx.named('specs.demands.due_from_source')`
      insert into demand_answers (org_id, project_id, demand_id, due_on, updated_by, created_at, updated_at)
      select org_id, ${projectId}, id, due_on, ${actor.userId}, ${at}, ${at} from demands where org_id = ${tx.orgId} and id = any(${idsOf(counted)}::uuid[]) and due_on is not null
      on conflict do nothing`
  }
  const changes = [...of('change'), ...of('number')]
  if (changes.length > 0) await applyChanges(tx, actor, list, changes, decision === 'accept', at)
  if (rows.length > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId,
      objectType: 'demand_list',
      objectId: listId,
      ...eventActor(actor),
      meta: actor.meta,
      verb: 'specs.demands.decided',
      data: { project_id: projectId, decision, added: decision === 'restore' ? rows.length : of('add').length, changed: changes.length, dropped: of('drop').length },
    })
    await touchProject(tx, projectId, at)
  }
  return { decided: rows.length, skipped: wanted.length - rows.length }
}

/** Puts the words and the number found in the newer version into the demand they are of, or only its place there. */
async function applyChanges(tx: OrgTx, actor: SpecsChangeActor, list: ListRow, found: readonly DemandRow[], accepted: boolean, at: Date): Promise<void> {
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
    deliverable: d.deliverable,
    acceptance: d.acceptance,
    penalty: d.hasPenalty,
    due_on: d.sourceDueOn,
  }))
  const words = accepted
    ? tx.fragment`, previous_number = d.number, previous_body = d.body, number = r.number, body = r.body, number_key = r."numberKey", text_key = r."textKey", kind = r.kind,
        deliverable = coalesce(r.deliverable, d.deliverable), acceptance = coalesce(r.acceptance, d.acceptance), has_penalty = coalesce(r.penalty, d.has_penalty), due_on = coalesce(r.due_on, d.due_on),
        change = case when r.pending = 'number' then 'renumbered' else 'changed' end, change_edition = ${list.edition}`
    : tx.fragment``
  // a demand that keeps its old words can meet its double in the section: it stands without one then. One whose part of
  // the source stayed as it was (a further file said it again) is in this version already and stays where it stands.
  const section = accepted
    ? tx.fragment`r.section`
    : tx.fragment`case when not exists (select 1 from demands o where o.org_id = d.org_id and o.list_id = d.list_id and o.id <> d.id and o.number_key = d.number_key and o.text_key = d.text_key) then r.section end`
  if (accepted) {
    // another day than the one the older words gave
    await tx.named('specs.demands.new_days')`
      insert into demand_answers as a (org_id, project_id, demand_id, due_on, updated_by, created_at, updated_at)
      select d.org_id, ${list.projectId}, d.id, r.due_on, ${actor.userId}, ${at}, ${at}
      from jsonb_to_recordset((${{ rows: values }}::jsonb) -> 'rows') as r(id uuid, due_on date) join demands d on d.org_id = ${tx.orgId} and d.id = r.id
      where r.due_on is not null and r.due_on is distinct from d.due_on
      on conflict (org_id, project_id, demand_id) do update set due_on = excluded.due_on, revision = a.revision + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  }
  await tx.named('specs.demands.apply_changes')`
    update demands d set edition = ${list.edition}, section_id = ${section}, position = r.position, heading_path = array(select jsonb_array_elements_text(r.heading_path)), file_id = r.file, file_version = r.version,
      sheet_row = r.row, decided_by = ${actor.userId}, decided_at = ${at}, updated_at = ${at} ${words}
    from jsonb_to_recordset((${{ rows: values }}::jsonb) -> 'rows') as r(id uuid, section uuid, position int, number text, body text, "numberKey" text, "textKey" text, kind text, heading_path jsonb, file uuid, version int, row int, pending text,
      deliverable text, acceptance text, penalty boolean, due_on date)
    where d.org_id = ${tx.orgId} and d.id = r.id ${accepted ? tx.fragment`` : tx.fragment`and d.edition < ${list.edition}`}`
  if (!accepted) return
  // the answer was to other words: it can be read, and somebody says again whether it holds. What the customer accepted was
  // what the older words asked for: its day and proof stand in the note.
  const reworded = values.filter((v) => v.pending === 'change').map((v) => v.id)
  if (reworded.length === 0) return
  const demands = uuids(reworded.flatMap((id) => id ?? []))
  if (list.kind === 'regulation') {
    // SCP-7: what covers a control was chosen for its old words, in each project that uses the list
    await tx.named('specs.demands.recheck')`
      insert into demand_answers as a (org_id, project_id, demand_id, recheck_at, updated_by, created_at, updated_at)
      select ${tx.orgId}, c.project_id, c.demand_id, ${at}, ${actor.userId}, ${at}, ${at} from (
        select project_id, demand_id from demand_requirements where org_id = ${tx.orgId} and demand_id = any(${demands}::uuid[]) and status = 'accepted'
        union select project_id, demand_id from control_proofs where org_id = ${tx.orgId} and demand_id = any(${demands}::uuid[])
      ) c on conflict (org_id, project_id, demand_id) do update set recheck_at = excluded.recheck_at, revision = a.revision + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  }
  await tx.named('specs.demands.reopen')`
    update demand_answers set state = 'open', note = 'demand_changed', note_detail = left(accepted_on::text || ' ' || accepted_proof, 500), reopened_from = null, state_by = ${actor.userId}, state_at = ${at},
      accepted_on = null, accepted_proof = null, accepted_by = null, accepted_at = null, revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${at}
    where org_id = ${tx.orgId} and demand_id = any(${demands}::uuid[]) and (state <> 'open' or reopened_from is not null or accepted_on is not null)`
}

/** A demand a person adds: with a section, its words are looked for there; without one, it was said elsewhere. */
const demandTaken = () => new ApiError('name_taken', 'The list has this demand already.', { details: { reason: 'demand_taken' } })

export async function createDemand(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, body: CreateDemandBody): Promise<string> {
  const list = await requireOwnList(tx, projectId, listId)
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
  const source = section ? await sectionReader(tx, actor.userId, projectId)(section) : null
  const found = source ? demandFinder(source).find(body.text, body.number) : null
  if (typeof found === 'string') throw new DemandsRefused(found === 'number_not_found' ? 'number_not_found' : 'quote_not_found')
  const number = found ? found.number : body.number
  const text = found ? found.text : body.text
  const { numberKey, textKey } = keysOf(number, text)
  // one that stands in no section is compared with the whole list: the index `demands_section_key_idx` knows sections only
  const [same] = section
    ? []
    : await tx.named('specs.demands.same_words')<{ id: string }>`
        select id from demands where org_id = ${tx.orgId} and list_id = ${listId} and number_key = ${numberKey} and text_key = ${textKey} and status in ('found', 'listed') limit 1`
  if (same) throw demandTaken()
  // a later version is compared as a whole first, with what a person adds to it
  const status = section && list.edition > 1 && list.comparedAt === null ? 'found' : 'listed'
  const position = section && found ? section.position * POSITIONS_PER_SECTION + Math.min(found.line, POSITIONS_PER_SECTION - 1) : ADDED_POSITION
  const [row] = await tx.named('specs.demands.insert_added')<{ id: string }>`
    insert into demands (id, org_id, list_id, section_id, edition, position, number, number_key, title, body, text_key, kind, heading_path, file_id, file_version, sheet_row, status, source, created_by, decided_by, decided_at, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${listId}, ${section?.id ?? null}, ${list.edition}, ${position}, ${number}, ${numberKey}, ${body.title}, ${text}, ${textKey}, ${body.kind},
      array(select jsonb_array_elements_text((${{ path: found?.headingPath.slice(-20) ?? [] }}::jsonb) -> 'path')), ${source?.fileId ?? null}, ${source?.fileVersion ?? null}, ${found?.row ?? null}, ${status}, 'person', ${actor.userId}, ${status === 'listed' ? actor.userId : null}, ${status === 'listed' ? at : null}, ${at}, ${at})
    on conflict do nothing returning id`
  if (!row) throw demandTaken()
  await recordSpecsEvent(tx, ctx, { projectId, objectType: 'demand', objectId: id, ...eventActor(actor), meta: actor.meta, verb: 'specs.demand.created', data: { project_id: projectId, list_id: listId } })
  await touchProject(tx, projectId, at)
  return id
}

// ── the project's answer ────────────────────────────────────────────────────

const ANSWER_FIELDS = ['kind', 'title', 'state', 'answer', 'reason', 'owner', 'due_on', 'deliverable', 'acceptance', 'has_penalty', 'accepted'] as const
/** What is said of the demand itself; the rest is the project's answer. */
const DEMAND_FIELDS: readonly AnswerField[] = ['kind', 'title', 'deliverable', 'acceptance', 'has_penalty']
type AnswerField = (typeof ANSWER_FIELDS)[number]

interface Answer {
  kind: DemandRow['kind']
  title: string | null
  state: DemandState
  answer: string
  reason: string
  owner: string | null
  due_on: string | null
  deliverable: string | null
  acceptance: string | null
  has_penalty: boolean | null
  accepted: { on: string; proof: string } | null
}
const answerOf = (row: DemandRow): Answer => ({ kind: row.kind, title: row.title, state: row.state ?? 'open', answer: row.answer ?? '', reason: row.reason ?? '', owner: row.ownerUserId, due_on: row.dueOn,
  deliverable: row.deliverable, acceptance: row.acceptance, has_penalty: row.hasPenalty, accepted: row.acceptedOn === null ? null : { on: row.acceptedOn, proof: row.acceptedProof ?? '' } })

/** The answer once `body` is saved, and which fields that changes. */
function changedAnswer(row: DemandRow, body: Omit<UpdateDemandBody, 'revision'>): { now: Answer; next: Answer; fields: AnswerField[] } {
  const now = answerOf(row)
  const next: Answer = {
    kind: body.kind ?? now.kind,
    title: body.title === undefined ? now.title : body.title,
    state: body.state ?? now.state,
    answer: body.answer?.replace(/\r\n?/g, '\n') ?? now.answer,
    reason: body.reason?.replace(/\r\n?/g, '\n') ?? now.reason,
    owner: body.ownerUserId === undefined ? now.owner : body.ownerUserId,
    due_on: body.dueOn === undefined ? now.due_on : body.dueOn,
    deliverable: body.deliverable === undefined ? now.deliverable : body.deliverable || null,
    acceptance: body.acceptance === undefined ? now.acceptance : body.acceptance?.replace(/\r\n?/g, '\n') || null,
    has_penalty: body.hasPenalty === undefined ? now.has_penalty : body.hasPenalty,
    accepted: body.accepted === undefined ? now.accepted : body.accepted && { on: body.accepted.on, proof: body.accepted.proof.replace(/\r\n?/g, '\n') },
  }
  const isSame = (f: AnswerField) => (f === 'accepted' ? now.accepted?.on === next.accepted?.on && now.accepted?.proof === next.accepted?.proof : now[f] === next[f])
  return { now, next, fields: ANSWER_FIELDS.filter((f) => !isSame(f)) }
}

/**
 * SCP-7: how the answers of a list are read. `isControls`: its demands are controls of a regulation, whose state is
 * worked out; a person only says that one is not relevant, and why.
 */
export interface AnswerRules {
  isControls: boolean
}
export const rulesOf = (list: Pick<ListRow, 'kind'>, controlsOn: boolean): AnswerRules => ({ isControls: controlsOn && list.kind === 'regulation' })

/** The state of a control is not a person's to say; `isUndo` puts back one from before the list was a regulation's. */
function requireWorkedOut(rules: AnswerRules, next: DemandState | undefined, isUndo: boolean): void {
  if (!rules.isControls || isUndo || next === undefined || next === 'open' || next === 'not_a_demand') return
  throw new ApiError('validation_failed', 'The state of a control is worked out from its requirements, tests and proofs. Link a requirement or add a proof, or say why it is not relevant.', {
    details: [{ path: 'state', code: 'custom', message: 'cannot be set for a control' }],
  })
}

/** Why a demand cannot have this state yet; null when it can. `met` rests on a requirement, or on a reason why it needs none. */
function missingReason({ state, reason }: Answer, hasRequirement: boolean, { isControls }: AnswerRules): string | null {
  if (reason !== '') return null
  if (isControls && state === 'not_a_demand') return 'Say why it is not relevant.'
  if (state === 'partly_met') return 'Say what is missing.'
  if (state === 'refused') return 'Say why it is refused.'
  return state === 'met' && !hasRequirement ? 'Link a requirement that answers it, or say why it needs none.' : null
}

/**
 * Whether a change of many demands gives this one another state and says no reason: the reason it has was given for the
 * state before ("Partly met: the transfer is missing") and says nothing of the new one. Nobody sees it while they change many.
 */
const isReasonOfOldState = (row: Pick<DemandRow, 'state'>, { state, reason }: Pick<UpdateDemandBody, 'state' | 'reason'>): boolean =>
  reason === undefined && state !== undefined && (row.state ?? 'open') !== 'open' && state !== row.state

/** Which of these people can answer for a demand of the list: members of the organisation who may open it. */
async function ownersOf(tx: OrgTx, list: ListRow, userIds: ReadonlyArray<string | null | undefined>): Promise<Set<string>> {
  const ids = userIds.filter((id) => typeof id === 'string')
  if (ids.length === 0) return new Set()
  const rows = await tx.named('specs.demands.owner_members')<{ id: string }>`
    select m.user_id as id from memberships m where m.org_id = ${tx.orgId} and m.user_id = any(${uuids(ids)}::uuid[])
      and (not ${list.isLimited} or exists (select 1 from demand_list_members p where p.org_id = m.org_id and p.list_id = ${list.id} and p.user_id = m.user_id))`
  return new Set(rows.map((r) => r.id))
}
const notAnOwner = (list: ListRow) =>
  list.isLimited
    ? new ApiError('validation_failed', 'The person is not one of the people the list is for.', { details: [{ path: 'ownerUserId', code: 'custom', message: 'is not one of the people the list is for' }] })
    : new ApiError('validation_failed', 'The person is not a member of the organisation.', { details: [{ path: 'ownerUserId', code: 'custom', message: 'is not a member of the organisation' }] })

/** Whether somebody says the state now: they set it, or gave it another reason. */
const isStated = (next: Pick<Answer, 'state'>, fields: readonly AnswerField[]) => fields.includes('state') || (fields.includes('reason') && next.state !== 'open')

/**
 * Stores answers. Why a demand is open again (`note`) is kept beside a new answer, so that an undo shows it as before; it
 * goes when a person opens the demand again themselves.
 */
async function saveAnswers(tx: OrgTx, actor: SpecsChangeActor, projectId: string, answers: ReadonlyArray<{ id: string; next: Answer; fields: readonly AnswerField[] }>, isUndo: boolean, at: Date): Promise<void> {
  if (answers.length === 0) return
  const demands = answers.filter((a) => a.fields.some((f) => DEMAND_FIELDS.includes(f))).map(({ id, next }) => ({ id, kind: next.kind, title: next.title, deliverable: next.deliverable, acceptance: next.acceptance, penalty: next.has_penalty }))
  if (demands.length > 0) {
    await tx.named('specs.demands.set_fields')`
      update demands d set kind = r.kind, title = r.title, deliverable = r.deliverable, acceptance = r.acceptance, has_penalty = r.penalty, updated_at = ${at}
      from jsonb_to_recordset((${{ v: demands }}::jsonb) -> 'v') as r(id uuid, kind text, title text, deliverable text, acceptance text, penalty boolean) where d.org_id = ${tx.orgId} and d.id = r.id`
  }
  await tx.named('specs.demands.answer')`
    insert into demand_answers as a (org_id, project_id, demand_id, state, answer, reason, owner_user_id, due_on, accepted_on, accepted_proof, accepted_by, accepted_at, state_by, state_at, updated_by, created_at, updated_at)
    select ${tx.orgId}, ${projectId}, r.id, r.state, r.answer, r.reason, r.owner, r.due_on, r.accepted_on, r.proof, case when r.accepted_on is not null then ${actor.userId}::uuid end, case when r.accepted_on is not null then ${at}::timestamptz end,
      case when r.stated then ${actor.userId}::uuid end, case when r.stated then ${at}::timestamptz end, ${actor.userId}, ${at}, ${at}
    from jsonb_to_recordset((${{ v: answers.map(({ id, fields, next: { accepted, ...next } }) => ({ id, ...next, stated: isStated(next, fields), accepted_on: accepted?.on ?? null, proof: accepted?.proof ?? null })) }}::jsonb) -> 'v')
      as r(id uuid, state text, answer text, reason text, owner uuid, due_on date, accepted_on date, proof text, stated boolean)
    on conflict (org_id, project_id, demand_id) do update set state = excluded.state, answer = excluded.answer, reason = excluded.reason, owner_user_id = excluded.owner_user_id, due_on = excluded.due_on,
      accepted_on = excluded.accepted_on, accepted_proof = excluded.accepted_proof,
      accepted_by = case when (a.accepted_on, a.accepted_proof) is distinct from (excluded.accepted_on, excluded.accepted_proof) then excluded.accepted_by else a.accepted_by end,
      accepted_at = case when (a.accepted_on, a.accepted_proof) is distinct from (excluded.accepted_on, excluded.accepted_proof) then excluded.accepted_at else a.accepted_at end,
      note = case when ${isUndo} or excluded.state <> 'open' or a.state = 'open' then a.note end,
      note_detail = case when ${isUndo} or excluded.state <> 'open' or a.state = 'open' then a.note_detail end,
      reopened_from = case when ${isUndo} or excluded.state <> 'open' or a.state = 'open' then a.reopened_from end,
      state_by = case when excluded.state_at is null then a.state_by else excluded.state_by end, state_at = coalesce(excluded.state_at, a.state_at),
      revision = a.revision + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
}

/** The first field of `body` that only a clause of a contract has; null when there is none (`specs.contract_scope` asks the same). */
export const saysMoreOfClause = (body: UpdateDemandBody): 'deliverable' | 'acceptance' | 'hasPenalty' | 'accepted' | null =>
  (['deliverable', 'acceptance', 'hasPenalty', 'accepted'] as const).find((f) => body[f] !== undefined) ?? null

/**
 * Saves a project's answer to a listed demand. 409 `stale_revision` when it changed since `body.revision`; 400 for a state
 * that needs a reason (or a requirement) and has none. A save that changes nothing writes and records nothing.
 */
export async function updateDemand(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, demandId: string, body: UpdateDemandBody, controlsOn: boolean): Promise<void> {
  const list = await requireList(tx, projectId, listId)
  const rules = rulesOf(list, controlsOn)
  const isOfClause = saysMoreOfClause(body)
  if (isOfClause && list.kind !== 'contract') throw new ApiError('validation_failed', 'Only a clause of a contract has a deliverable, a way to accept it, a penalty and an acceptance.', { details: [{ path: isOfClause, code: 'custom', message: 'is for clauses of a contract' }] })
  const row = await requireDemand(tx, list, demandId)
  if (row.status !== 'listed') throw new ApiError('not_found')
  const { now, next, fields } = changedAnswer(row, body)
  if (fields.length === 0) return
  if (list.isUsed && fields.some((f) => DEMAND_FIELDS.includes(f))) throw notTheProjects()
  if (fields.includes('state')) requireWorkedOut(rules, next.state, false)
  if ((row.revision ?? 0) !== body.revision) throw new ApiError('stale_revision', 'Somebody changed this demand since you opened it: look at it again, then save.', { details: { revision: row.revision ?? 0 } })
  const missing = missingReason(next, (await acceptedRequirements(tx, projectId, [demandId])).has(demandId), rules)
  if (missing) throw new ApiError('validation_failed', missing, { details: [{ path: 'reason', code: 'custom', message: 'is needed for this state' }] })
  if (next.owner !== null && next.owner !== now.owner && !(await ownersOf(tx, list, [next.owner])).has(next.owner)) throw notAnOwner(list)
  const at = new Date(ctx.now())
  // the server does not know where the person is: today is somewhere up to 14 hours ahead
  if (next.accepted && fields.includes('accepted') && next.accepted.on > new Date(at.getTime() + 14 * 3_600_000).toISOString().slice(0, 10)) {
    throw new ApiError('validation_failed', 'The day of the acceptance is still to come.', { details: [{ path: 'accepted.on', code: 'custom', message: 'is still to come' }] })
  }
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
const bodyOf = (answer: Answer, fields: readonly AnswerField[]): Omit<UpdateDemandBody, 'revision' | 'answer' | 'title'> => ({
  ...(fields.includes('kind') ? { kind: answer.kind } : {}),
  ...(fields.includes('state') ? { state: answer.state } : {}),
  ...(fields.includes('reason') ? { reason: answer.reason } : {}),
  ...(fields.includes('owner') ? { ownerUserId: answer.owner } : {}),
  ...(fields.includes('due_on') ? { dueOn: answer.due_on } : {}),
})

/**
 * Changes many demands in one step, and answers what takes it back. One that somebody else changed meanwhile, that lacks a
 * reason for its new state, or that is not listed any more is skipped and named; the rest is changed.
 */
export async function changeDemands(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, body: ChangeDemandsBody, controlsOn: boolean): Promise<ChangeDemandsResult> {
  const list = await requireList(tx, projectId, listId)
  const rules = rulesOf(list, controlsOn)
  if (list.isUsed && body.changes.some((c) => c.kind !== undefined)) throw notTheProjects()
  for (const c of body.changes) requireWorkedOut(rules, c.state, body.isUndo)
  const wanted = new Map(body.changes.map((c) => [c.demandId, c]))
  const rows = new Map((await lockDemands(tx, list, [...wanted.keys()])).map((d) => [d.id, d]))
  const answered = await acceptedRequirements(tx, projectId, [...rows.keys()])
  const members = await ownersOf(tx, list, body.changes.map((c) => c.ownerUserId))
  const skipped: ChangeDemandsResult['skipped'] = []
  const changes: Array<{ id: string; now: Answer; next: Answer; fields: AnswerField[]; revision: number }> = []
  for (const [demandId, change] of wanted) {
    const row = rows.get(demandId)
    if (row?.status !== 'listed') {
      skipped.push({ demandId, why: 'not_listed' })
      continue
    }
    const isLeft = typeof change.ownerUserId === 'string' && !members.has(change.ownerUserId)
    if (isLeft && !body.isUndo) throw notAnOwner(list)
    // an undo cannot give a demand back to somebody who left the organisation, or the people of the list
    const { now, next, fields } = changedAnswer(row, { ...change, ...(isLeft ? { ownerUserId: null } : {}), ...(!body.isUndo && isReasonOfOldState(row, change) ? { reason: '' } : {}) })
    if (fields.length === 0) continue
    if ((row.revision ?? 0) !== change.revision) skipped.push({ demandId, why: 'stale' })
    else if (missingReason(next, answered.has(demandId), rules)) skipped.push({ demandId, why: 'needs_reason' })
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
