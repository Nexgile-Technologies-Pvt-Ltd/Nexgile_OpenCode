/**
 * What a person adds and says for a control in a project (SCP-7): proofs (a link, a document of the project or a file,
 * each good until a day), and that its requirements and proofs still hold after its words changed. The file of a proof is
 * an attachment of it (attachments.ts), so it has the rights of the project.
 *
 * Locks: the control's demand, then the proof.
 */
import type { OrgTx } from '@nexgile/db'
import { CONTROL_LIMITS, normalizeExternalUrl, type CreateControlProofBody, type UpdateControlProofBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { requireDemand, requireList, type DemandRow, type ListRow } from '../demands/store.ts'
import { limitReached, touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { dayOf, IS_LIVE_DOCUMENT } from './chain.ts'
import { requireControls } from './page.ts'

/** Which control a change is for. */
export interface ControlPlace {
  projectId: string
  listId: string
  demandId: string
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, code: 'custom', message }] })

/** The control, locked: a listed demand of a regulation that is no explanation. */
async function lockControl(tx: OrgTx, { projectId, listId, demandId }: ControlPlace): Promise<{ list: ListRow; demand: DemandRow }> {
  const list = await requireList(tx, projectId, listId)
  requireControls(list)
  const demand = await requireDemand(tx, list, demandId)
  if (demand.status !== 'listed' || demand.kind === 'information') throw new ApiError('conflict', 'This demand is not a control of the list (any more).', { details: { reason: 'not_a_control' } })
  return { list, demand }
}

/** A proof is good until a day from today on, at most ten years ahead. */
function requireDay(day: string, today: string): void {
  const last = `${Number(today.slice(0, 4)) + CONTROL_LIMITS.proofYears}${today.slice(4)}`
  if (day < today) throw invalid('body.goodUntil', 'is in the past')
  if (day > last) throw invalid('body.goodUntil', `is more than ${CONTROL_LIMITS.proofYears} years ahead`)
}

type Verb = 'specs.control_proof.added' | 'specs.control_proof.changed' | 'specs.control_proof.deleted'

async function record(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, place: ControlPlace, verb: Verb, proof: { id: string; kind: CreateControlProofBody['kind']; goodUntil: string }, at: Date): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: place.projectId,
    objectType: 'demand',
    objectId: place.demandId,
    ...eventActor(actor),
    meta: actor.meta,
    verb,
    data: { project_id: place.projectId, list_id: place.listId, proof_id: proof.id, kind: proof.kind, good_until: proof.goodUntil },
  })
  await touchProject(tx, place.projectId, at)
}

/** Adds a proof, and answers its id. One whose kind is a file proves nothing until its file is there and checked. */
export async function addProof(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, place: ControlPlace, body: CreateControlProofBody): Promise<string> {
  await lockControl(tx, place)
  const at = new Date(ctx.now())
  requireDay(body.goodUntil, dayOf(at))
  const [count] = await tx.named('specs.controls.proof_count')<{ n: number }>`
    select count(*)::int as n from control_proofs where org_id = ${tx.orgId} and project_id = ${place.projectId} and demand_id = ${place.demandId}`
  if (count!.n >= CONTROL_LIMITS.proofsPerControl) throw limitReached(ctx, 'proofs_per_control', CONTROL_LIMITS.proofsPerControl)
  if (body.kind === 'document') {
    const [document] = await tx.named('specs.controls.proof_document')<{ id: string }>`
      select x.id from spec_documents x where x.org_id = ${tx.orgId} and x.project_id = ${place.projectId} and x.id = ${body.documentId} and ${IS_LIVE_DOCUMENT(tx)} for key share`
    if (!document) throw invalid('body.documentId', 'is not a document of the project')
  }
  const id = Bun.randomUUIDv7()
  await tx.named('specs.controls.add_proof')`
    insert into control_proofs (id, org_id, project_id, demand_id, kind, title, url, document_id, good_until, created_by, updated_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${place.projectId}, ${place.demandId}, ${body.kind}, ${body.title}, ${body.kind === 'link' ? normalizeExternalUrl(body.url) : null}, ${body.kind === 'document' ? body.documentId : null}::uuid,
      ${body.goodUntil}::date, ${actor.userId}, ${actor.userId}, ${at}, ${at})`
  await record(tx, ctx, actor, place, 'specs.control_proof.added', { id, ...body }, at)
  return id
}

interface StoredProof {
  id: string
  kind: CreateControlProofBody['kind']
  title: string
  goodUntil: string
  revision: number
}

async function lockProof(tx: OrgTx, place: ControlPlace, proofId: string): Promise<StoredProof> {
  await lockControl(tx, place)
  const [proof] = await tx.named('specs.controls.lock_proof')<StoredProof>`
    select id, kind, title, good_until::text as "goodUntil", revision from control_proofs
    where org_id = ${tx.orgId} and project_id = ${place.projectId} and demand_id = ${place.demandId} and id = ${proofId} for update`
  if (!proof) throw new ApiError('not_found')
  return proof
}

/** Renews a proof, or gives it another title. 409 `stale_revision` when it changed since `body.revision`. */
export async function changeProof(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, place: ControlPlace, proofId: string, body: UpdateControlProofBody): Promise<void> {
  const proof = await lockProof(tx, place, proofId)
  if (proof.revision !== body.revision) throw new ApiError('stale_revision', 'Somebody changed this proof since you opened it: look at it again, then save.', { details: { revision: proof.revision } })
  const [title, goodUntil] = [body.title ?? proof.title, body.goodUntil ?? proof.goodUntil]
  if (title === proof.title && goodUntil === proof.goodUntil) return
  const at = new Date(ctx.now())
  if (goodUntil !== proof.goodUntil) requireDay(goodUntil, dayOf(at))
  await tx.named('specs.controls.change_proof')`
    update control_proofs set title = ${title}, good_until = ${goodUntil}::date, revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${proofId}`
  await record(tx, ctx, actor, place, 'specs.control_proof.changed', { ...proof, goodUntil }, at)
}

/** Takes a proof away; its file goes with the next sweep of the attachments. */
export async function deleteProof(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, place: ControlPlace, proofId: string): Promise<void> {
  const proof = await lockProof(tx, place, proofId)
  await tx.named('specs.controls.delete_proof')`delete from control_proofs where org_id = ${tx.orgId} and id = ${proofId}`
  await record(tx, ctx, actor, place, 'specs.control_proof.deleted', proof, new Date(ctx.now()))
}

/** A person looked at the requirements and proofs of a control whose words changed: they hold for the new words too. */
export async function checkControl(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, place: ControlPlace): Promise<void> {
  const { demand } = await lockControl(tx, place)
  if (demand.recheckAt === null) return
  const at = new Date(ctx.now())
  await tx.named('specs.controls.checked')`
    update demand_answers set recheck_at = null, revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${at}
    where org_id = ${tx.orgId} and project_id = ${place.projectId} and demand_id = ${place.demandId}`
  await recordSpecsEvent(tx, ctx, {
    projectId: place.projectId,
    objectType: 'demand',
    objectId: place.demandId,
    ...eventActor(actor),
    meta: actor.meta,
    verb: 'specs.control.checked',
    data: { project_id: place.projectId, list_id: place.listId },
  })
  await touchProject(tx, place.projectId, at)
}
