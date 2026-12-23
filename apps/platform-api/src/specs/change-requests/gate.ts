/**
 * SCP-3: what reopening an approved phase rests on (docs/specs/change-requests.md#reopening-after-a-frozen-version), for
 * `approvals.ts`, in its transaction.
 *
 * With the project's setting on, a phase of a spec that is in a frozen version is reopened for an accepted change
 * request that names the spec, or for an open urgent fix (IMP-5), which the setting never stops. Without either: 409
 * `change_request_required`. While `specs.change_requests` is off, or the spec is in no frozen version, nothing is
 * asked. A request or an urgent fix that is named is kept with the reopen in any case.
 */
import type { OrgTx } from '@nexgile/db'
import { changeRequestKey, type ChangeEffect, type PhaseChangeRequests, type SpecPhase } from '@nexgile/platform-client'
import { parseWorkflowState, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import { phasesOfChange } from './phases.ts'
import { CHANGE_REQUESTS_FLAG, newestFrozen, readSettings, urgentFixesBeside, uuidArray } from './store.ts'

export interface GateEnv {
  events: SpecsEventContext
  now: () => number
  flagEnabled?: (key: typeof CHANGE_REQUESTS_FLAG, ctx: { orgId: string; userId?: string }) => boolean
}

export interface GatedSpec {
  id: string
  projectId: string
  workflow: Pick<SpecWorkflowState, 'flow' | 'approvals'>
}

/** What a phase is reopened for, kept with the reopen. */
export interface Warrant {
  changeRequest: { id: string; number: number; title: string } | null
  urgentFix: { id: string; text: string } | null
}
export const NO_WARRANT: Warrant = { changeRequest: null, urgentFix: null }

const isOn = (env: GateEnv, orgId: string, userId: string) => env.flagEnabled?.(CHANGE_REQUESTS_FLAG, { orgId, userId }) ?? true

/** A live spec as the gate asks for it, or 404. */
export async function gatedSpec(tx: OrgTx, specId: string): Promise<GatedSpec> {
  const [row] = await tx.named('specs.change_requests.spec')<{ id: string; projectId: string; workflow: unknown }>`
    select id, project_id as "projectId", workflow from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
  const workflow = row ? parseWorkflowState(row.workflow) : null
  if (!row || !workflow) throw new ApiError('not_found')
  return { ...row, workflow }
}

/** Whether a reopen of the spec needs a request now, and the frozen version that asks for it. */
export async function gateOf(tx: OrgTx, env: GateEnv, userId: string, spec: Pick<GatedSpec, 'id' | 'projectId'>): Promise<{ required: boolean; release: string | null }> {
  if (!isOn(env, tx.orgId, userId)) return { required: false, release: null }
  const settings = await readSettings(tx, spec.projectId)
  if (!settings?.required) return { required: false, release: null }
  const release = await newestFrozen(tx, spec.projectId, spec.id)
  return { required: release !== null, release: release?.name ?? null }
}

/** The sentence leads to the form: the web app opens it with the spec and the phase filled in. */
const required = (release: string | null, message: string, reason: string) => new ApiError('change_request_required', message, { details: { reason, ...(release ? { release } : {}) } })

interface NamingRequest {
  id: string
  number: number
  title: string
  documents: ChangeEffect['documents']
}

/** The accepted requests of the project that name the spec and whose change is not made yet, the newest first. */
async function acceptedFor(tx: OrgTx, spec: Pick<GatedSpec, 'id' | 'projectId'>, only: { number?: number; suggestionIds?: readonly string[] } = {}): Promise<NamingRequest[]> {
  const suggestions = only.suggestionIds ? uuidArray(only.suggestionIds) : null
  return tx.named('specs.change_requests.accepted_for')<NamingRequest>`
    select id, number, title, effect -> 'documents' as documents from change_requests
    where org_id = ${tx.orgId} and project_id = ${spec.projectId} and state = 'decided' and decision = 'accepted' and effect -> 'documents' @> ${JSON.stringify([{ specId: spec.id }])}::text::jsonb
      and (${only.number ?? null}::int is null or number = ${only.number ?? null}::int) and (${suggestions}::uuid[] is null or suggestion_ids @> ${suggestions}::uuid[])
    order by number desc limit 100`
}

/** The requests of the project that name the spec and wait for a decision, the newest first. */
async function waitingFor(tx: OrgTx, spec: Pick<GatedSpec, 'id' | 'projectId'>): Promise<NamingRequest[]> {
  return tx.named('specs.change_requests.undecided_for')<NamingRequest>`
    select id, number, title, effect -> 'documents' as documents from change_requests
    where org_id = ${tx.orgId} and project_id = ${spec.projectId} and state = 'in_review' and effect -> 'documents' @> ${JSON.stringify([{ specId: spec.id }])}::text::jsonb
    order by number desc limit 100`
}

/** Whether the change of a request concerns the phase: its document's own, or a later one. */
const covers = (r: NamingRequest, spec: GatedSpec, phase: SpecPhase): boolean =>
  phasesOfChange(spec.workflow, r.documents.filter((d) => d.specId === spec.id).map((d) => d.document.kind)).includes(phase)

/** What a person reopens a phase for (`specs.phases.reopen`). */
export async function warrantOfReopen(tx: OrgTx, env: GateEnv, userId: string, spec: GatedSpec, phase: SpecPhase, named: { changeRequest?: number | undefined; urgentFixId?: string | undefined }): Promise<Warrant> {
  if (!isOn(env, tx.orgId, userId)) return NO_WARRANT
  const gate = await gateOf(tx, env, userId, spec)
  if (named.changeRequest !== undefined) {
    const key = changeRequestKey(named.changeRequest)
    const [request] = await acceptedFor(tx, spec, { number: named.changeRequest })
    if (request && covers(request, spec, phase)) return { ...NO_WARRANT, changeRequest: { id: request.id, number: request.number, title: request.title } }
    throw required(gate.release, `${key} is not an accepted change request that names this phase of the spec.`, 'not_this_phase')
  }
  if (named.urgentFixId !== undefined) {
    const fix = (await urgentFixesBeside(tx, spec.projectId, 100, true)).find((f) => f.id === named.urgentFixId)
    if (fix) return { ...NO_WARRANT, urgentFix: { id: fix.id, text: fix.text } }
    throw required(gate.release, 'This is not an open urgent fix of the project.', 'not_open')
  }
  if (gate.required) throw required(gate.release, withoutRequest(gate.release), 'none')
  return NO_WARRANT
}

const withoutRequest = (release: string | null) =>
  `The spec is in the frozen version ${release ?? ''}: reopening an approved phase needs an accepted change request. Write one, and reopen the phase with it once it is accepted.`

/** What accepting suggestions on an approved document reopens its phase for: the request, or the urgent fix, that named all of them. */
export async function warrantOfSuggestions(tx: OrgTx, env: GateEnv, userId: string, spec: GatedSpec, suggestionIds: readonly string[]): Promise<Warrant> {
  if (!isOn(env, tx.orgId, userId)) return NO_WARRANT
  const [request] = await acceptedFor(tx, spec, { suggestionIds })
  if (request) return { ...NO_WARRANT, changeRequest: { id: request.id, number: request.number, title: request.title } }
  const [fix] = await tx.named('specs.change_requests.urgent_fix_of')<{ id: string; text: string }>`
    select f.id, f.body as text from urgent_fixes f
    where f.org_id = ${tx.orgId} and f.project_id = ${spec.projectId} and f.state = 'open' and f.draft_job_id is not null
      and not exists (select 1 from spec_suggestions s where s.org_id = f.org_id and s.id = any(${uuidArray(suggestionIds)}::uuid[]) and s.source_ref ->> 'agentRunId' is distinct from f.draft_job_id::text) limit 1`
  if (fix) return { ...NO_WARRANT, urgentFix: fix }
  const gate = await gateOf(tx, env, userId, spec)
  if (gate.required) {
    throw required(gate.release, `The spec is in the frozen version ${gate.release}: a suggestion on an approved document is accepted with an accepted change request that names it. Write one with this suggestion.`, 'none')
  }
  return NO_WARRANT
}

/** What the reopen dialog offers for a phase. */
export async function phaseRequests(tx: OrgTx, env: GateEnv, userId: string, spec: GatedSpec, phase: SpecPhase): Promise<Omit<PhaseChangeRequests, 'mayCreate'>> {
  if (!isOn(env, tx.orgId, userId)) return { required: false, release: null, requests: [], waiting: [], urgentFixes: [] }
  const gate = await gateOf(tx, env, userId, spec)
  const ofPhase = (found: readonly NamingRequest[]) => found.filter((r) => covers(r, spec, phase)).map((r) => ({ number: r.number, key: changeRequestKey(r.number), title: r.title }))
  const requests = ofPhase(await acceptedFor(tx, spec))
  const waiting = gate.required ? ofPhase(await waitingFor(tx, spec)).slice(0, 10) : []
  // an urgent fix is named where a request would be asked for; elsewhere the reason alone is enough
  const urgentFixes = gate.required ? (await urgentFixesBeside(tx, spec.projectId, 100, true)).map(({ id, text }) => ({ id, text })) : []
  return { ...gate, requests, waiting, urgentFixes }
}

/**
 * Accepted requests whose change is made: every spec of theirs that had approved phases was reopened for them, and all
 * of those phases are approved again. Called when a phase of `spec` was approved.
 */
export async function finishRequestsOf(tx: OrgTx, env: GateEnv, actor: SpecsChangeActor, spec: { id: string; projectId: string }): Promise<void> {
  const requests = await tx.named('specs.change_requests.waiting_for')<{ id: string; number: number; specs: ChangeEffect['specs'] }>`
    select id, number, effect -> 'specs' as specs from change_requests
    where org_id = ${tx.orgId} and project_id = ${spec.projectId} and state = 'decided' and decision = 'accepted' and effect -> 'specs' @> ${JSON.stringify([{ id: spec.id }])}::text::jsonb order by id for update`
  for (const r of requests) {
    const touched = r.specs.filter((s) => s.phases.length > 0)
    if (!touched.some((s) => s.id === spec.id)) continue
    const now = await tx.named('specs.change_requests.approved_again')<{ id: string; approvals: Record<string, unknown> | null; reopened: boolean }>`
      select s.id, s.workflow -> 'approvals' as approvals, exists (select 1 from spec_phase_reopens p where p.org_id = s.org_id and p.spec_id = s.id and p.change_request_id = ${r.id}) as reopened
      from specs s where s.org_id = ${tx.orgId} and s.id = any(${uuidArray(touched.map((s) => s.id))}::uuid[]) and s.deleted_at is null`
    const made = now.every((s) => s.reopened && touched.find((t) => t.id === s.id)!.phases.every((p) => s.approvals?.[p] !== undefined))
    if (made) await finishInTx(tx, env, actor, { ...r, projectId: spec.projectId }, 'approved')
  }
}

/** The request is done: its change is made (`approved`), or an Admin or Owner says so (`person`). */
export async function finishInTx(tx: OrgTx, env: Pick<GateEnv, 'events' | 'now'>, actor: SpecsChangeActor, r: { id: string; number: number; projectId: string }, how: 'approved' | 'person'): Promise<void> {
  const at = new Date(env.now())
  await tx.named('specs.change_requests.finish')`
    update change_requests set state = 'done', done_at = ${at}, done_by = ${how === 'person' ? actor.userId : null}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${r.id}`
  await recordSpecsEvent(tx, env.events, {
    projectId: r.projectId,
    verb: 'specs.change_request.done',
    objectType: 'change_request',
    objectId: r.id,
    ...eventActor(actor),
    data: { project_id: r.projectId, request: changeRequestKey(r.number), how },
    meta: actor.meta,
  })
}
