/**
 * SCP-3: the changes of a project's change requests (docs/specs/change-requests.md): written, sent for decision, taken
 * back, decided, done, copied.
 *
 * - **Who**: everyone who may edit the project's documents writes, sends and takes back; the people of the rule it was
 *   sent with decide, one step after the other, as they would approve a phase; the project's Admins and Owners say that
 *   an accepted one is done, and keep the settings. An agent or an automation decides nothing, a token only with
 *   `specs:approve`.
 * - **Sending** keeps two things as they are then: the effect (`effect.ts`) and the rule that decides (the project's
 *   approval template, Standard without one, or one outside person). To change a sent request it is taken back, which
 *   takes back what was decided so far.
 * - **Deciding**: accepting counts in the person's open step, and the last approval accepts the request; refusing or
 *   postponing by anybody whose turn it is decides it at once. Nothing of a document changes by a decision. From then
 *   on the database refuses every change of the request, its effect and its decisions (migration `change_requests`).
 *
 * Every change writes one `specs.change_request.*` event (ids, the key, codes and numbers; never a title or a reason)
 * in its own transaction.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CHANGE_REQUEST_LIMITS,
  changeRequestKey,
  type ChangeEffect,
  type ChangeEffectNow,
  type ChangePlace,
  type ChangeRequestAction,
  type ChangeRequestDetail,
  type ChangeRequestNeed,
  type ChangeRequestSettings,
  type SetChangeRequestSettingsBody,
  type CreateChangeRequestBody as CreateBody,
  type DecideChangeRequestBody,
  type UpdateChangeRequestBody as UpdateBody,
} from '@nexgile/platform-client'
import { exactAnchorId, resolveSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model'
import { isApprovalOf, openStepNames, shortSteps, type ApprovalStepRule, type GivenApproval } from '@nexgile/spec-model/approval-steps'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { FlagKey } from '../../flags/registry.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { belongsTo, deputyMayApprove, roleMayApprove, sourceMayApprove, type Acting, type ApprovingRole } from '../approver-rules.ts'
import { actingOn, projectPeople, type ProjectPerson } from '../approvals.ts'
import { allowedSpecsActions, findLiveProject, type SpecsAction, type SpecsRole } from '../authz.ts'
import { deputiesAt, deputiesToTell } from '../deputies/store.ts'
import type { SpecsChangeActor } from '../store.ts'
import { effectSignature, workOutEffect, type EffectEnv } from './effect.ts'
import { finishInTx, type GateEnv } from './gate.ts'
import { notifyDecided, notifyDoneFor, notifyTurn, type Asked } from './notify.ts'
import { canReadTheChange, outsideDeciders } from './outside.ts'
import {
  CHANGE_REQUESTS_FLAG,
  changeRequestSettingsOf,
  givenBy,
  keptEffect,
  lockProjectRequests,
  newestFrozen,
  progressOf,
  readRequest,
  readSettings,
  requestJson,
  ruleOfTemplate,
  turnOf,
  uuidArray,
  verdictsOf,
  type ChangeRequestRow,
  type DecisionRule,
  type VerdictRow,
  withoutHidden,
} from './store.ts'

const L = CHANGE_REQUEST_LIMITS

export interface ChangeRequestsEnv extends EffectEnv, Omit<GateEnv, 'flagEnabled'> {
  notifier?: SpecsNotifier | undefined
  flagEnabled?: (key: FlagKey, ctx: { orgId: string; userId?: string }) => boolean
  onLimit?: (limit: string) => void
}

export const changeRequestsOn = (env: Pick<ChangeRequestsEnv, 'flagEnabled'>, orgId: string, userId: string): boolean => env.flagEnabled?.(CHANGE_REQUESTS_FLAG, { orgId, userId }) ?? true

/** The switch stops what is new; everything that exists can still be read. */
export function requireChangeRequests(env: Pick<ChangeRequestsEnv, 'flagEnabled'>, orgId: string, userId: string): void {
  if (!changeRequestsOn(env, orgId, userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: CHANGE_REQUESTS_FLAG } })
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const refused = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

// ---- who may ----

export interface Rights {
  role: SpecsRole
  allowed: ReadonlySet<SpecsAction>
}

/** What a person may do on the project now. 404 without a role on it. */
export async function rightsOn(tx: OrgTx, actor: Pick<SpecsChangeActor, 'userId' | 'scopes'>, projectId: string): Promise<Rights> {
  const project = await findLiveProject(tx, projectId)
  const { role, allowed } = project ? await allowedSpecsActions(tx, actor, project) : { role: null, allowed: [] }
  if (!role) throw new ApiError('not_found')
  return { role, allowed: new Set(allowed) }
}

/** What is missing before a request can be sent; its effect names a place once one of its documents or suggestions is still there. */
export function missingOf(r: Pick<ChangeRequestRow, 'askedBy' | 'why' | 'what' | 'places' | 'suggestionIds' | 'effortDays' | 'newDate' | 'dateStays'>, now: number): ChangeRequestNeed[] {
  const out: ChangeRequestNeed[] = []
  if (!r.askedBy) out.push('askedBy')
  if (!r.why) out.push('why')
  if (!r.what && r.suggestionIds.length === 0) out.push('what')
  if (r.places.length === 0 && r.suggestionIds.length === 0) out.push('places')
  if (r.effortDays === null) out.push('effort')
  // a new date that is over (everywhere on earth) is none: a draft or a copy can have waited longer than its date
  if (r.newDate ? r.newDate < new Date(now - 12 * 3_600_000).toISOString().slice(0, 10) : !r.dateStays) out.push('date')
  return out
}

function actionsOf(r: ChangeRequestRow, rights: Rights, isTurn: boolean): ChangeRequestAction[] {
  const edits = rights.allowed.has('document.edit')
  if (r.state === 'draft') return edits ? ['edit', 'delete', 'send'] : []
  if (r.state === 'in_review') return [...(edits ? (['take_back'] as const) : []), ...(isTurn ? (['decide'] as const) : [])]
  return [...(r.state === 'decided' && r.decision === 'accepted' && rights.allowed.has('project.manage') ? (['finish'] as const) : []), ...(edits ? (['copy'] as const) : [])]
}

// ---- the rule ----

/** The project's rule for its requests: the approval template it chose, else Standard. */
export async function ruleOf(tx: OrgTx, settings: ChangeRequestSettings): Promise<DecisionRule> {
  const [template] = settings.templateId
    ? await tx.named('specs.change_requests.template')<{ policy: unknown; steps: unknown }>`select policy, steps from approval_policy_templates where org_id = ${tx.orgId} and id = ${settings.templateId}`
    : []
  return ruleOfTemplate(template ?? { policy: null, steps: null })
}

/** 404 for a project that somebody archived a moment ago. */
async function settingsOf(tx: OrgTx, projectId: string): Promise<ChangeRequestSettings> {
  const settings = await readSettings(tx, projectId)
  if (!settings) throw new ApiError('not_found')
  return settings
}

/** One outside person decides alone. */
const outsideRule = (userId: string): DecisionRule => ({ steps: [{ id: 'outside', name: null, order: 1, approverRoles: [], approvers: [userId], required: 1 }], allowSamePerson: false })

const peopleIn = (people: readonly ProjectPerson[]) => (step: ApprovalStepRule) => people.filter((p) => roleMayApprove(step, p.userId, p.role))

/** Someone of several open steps is counted where the others can still fill the rest, as in a phase. */
const roomIn = (rule: DecisionRule, people: readonly ProjectPerson[], userId: string) => (step: ApprovalStepRule, forUserId: string | null, given: readonly GivenApproval[]) =>
  shortSteps(rule.steps, (s) => peopleIn(people)(s).map((p) => p.userId), { allowSamePerson: rule.allowSamePerson, given: [...given, { id: 'this', userId, forUserId, stepId: step.id }] }).length === 0

/** Of a request that was sent: the steps that nobody is left to complete, because people left, or may only read now. */
async function stuckSteps(tx: OrgTx, projectId: string, r: ChangeRequestRow, verdicts: readonly VerdictRow[]): Promise<NonNullable<ChangeRequestDetail['stuck']>> {
  if (r.state !== 'in_review' || !r.policy) return []
  if (r.outsideUserId) return (await outsideDeciders(tx, projectId)).some((p) => p.id === r.outsideUserId) ? [] : [{ name: null, people: 0, required: 1 }]
  const people = await projectPeople(tx, projectId)
  return shortSteps(r.policy.steps, (s) => peopleIn(people)(s).map((p) => p.userId), { allowSamePerson: r.policy.allowSamePerson, given: givenBy(verdicts) }).map((s) => ({ name: s.name, people: s.people, required: s.required }))
}

// ---- answers ----

/** A request as this person sees it, with what they may do and, for a draft they may send, who would decide. */
export async function requestDetail(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, r: ChangeRequestRow): Promise<ChangeRequestDetail> {
  const rights = await rightsOn(tx, actor, projectId)
  const verdicts = (await verdictsOf(tx, [r.id])).get(r.id) ?? []
  const on = changeRequestsOn(env, tx.orgId, actor.userId)
  const me = r.state === 'in_review' && sourceMayApprove(actor) ? await actingOn(tx, { userId: actor.userId, role: rights.role }, projectId, deputiesAt(env, tx.orgId)) : null
  const turn = me && turnOf(r, verdicts, me)
  const isTurn = turn !== null
  const away = on && turn?.forUserId ? me!.standsInFor.find((p) => p.userId === turn.forUserId) : undefined
  const allowed = on ? actionsOf(r, rights, isTurn) : []
  let deciders: ChangeRequestDetail['deciders'] = null
  if (allowed.includes('send')) {
    const rule = await ruleOf(tx, await settingsOf(tx, projectId))
    const people = await projectPeople(tx, projectId)
    deciders = {
      steps: rule.steps.map((step) => {
        const names = peopleIn(people)(step).map((p) => p.displayName)
        return { name: step.name, required: step.required, people: names.slice(0, 50), more: Math.max(0, names.length - 50) }
      }),
      outside: env.flagEnabled?.('specs.guests', { orgId: tx.orgId, userId: actor.userId }) === false ? [] : (await outsideDeciders(tx, projectId)).slice(0, 100),
    }
  }
  const stuck = await stuckSteps(tx, projectId, r, verdicts)
  return {
    request: await requestJson(tx, r, verdicts, isTurn),
    allowed,
    ...(stuck.length > 0 ? { stuck } : {}),
    ...(away ? { standsInFor: { userId: away.userId, displayName: away.displayName, until: away.until } } : {}),
    missing: r.state === 'draft' ? missingOf(r, env.now()) : [],
    deciders,
  }
}

export async function getDetail(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, number: number): Promise<ChangeRequestDetail> {
  const r = await readRequest(tx, projectId, number)
  if (!r) throw new ApiError('not_found')
  return requestDetail(tx, env, actor, projectId, r)
}

// ---- events ----

type RequestEvent =
  | { verb: 'specs.change_request.created'; data: { copied_from?: string } }
  | { verb: 'specs.change_request.updated'; data: { fields: string[] } }
  | { verb: 'specs.change_request.deleted' | 'specs.change_request.taken_back'; data: Record<never, never> }
  | { verb: 'specs.change_request.sent'; data: { decided_by: 'project' | 'outside'; requirements: number; specs: number; work_items: number; clauses: number } }
  | { verb: 'specs.change_request.approval_given' | 'specs.change_request.decided'; data: { decision: DecideChangeRequestBody['decision']; outside: boolean; forUserId?: string } }

async function record(tx: OrgTx, env: Pick<ChangeRequestsEnv, 'events'>, actor: SpecsChangeActor, r: Pick<ChangeRequestRow, 'id' | 'projectId' | 'number'>, e: RequestEvent): Promise<void> {
  await recordSpecsEvent(tx, env.events, {
    projectId: r.projectId,
    verb: e.verb,
    objectType: 'change_request',
    objectId: r.id,
    ...eventActor(actor),
    data: { project_id: r.projectId, request: changeRequestKey(r.number), ...e.data } as never,
    meta: actor.meta,
  })
}

// ---- writing ----

type Fields = Partial<Omit<z.output<typeof CreateBody>, 'title'>> & { title?: string | undefined }

/** Places that were not in the request before have to be in their documents now, each by its exact ID. */
async function checkedPlaces(tx: OrgTx, projectId: string, places: readonly ChangePlace[], before: readonly ChangePlace[]): Promise<ChangePlace[]> {
  const known = new Set(before.map((p) => `${p.documentId} ${p.anchor}`))
  const documents = await tx.named('specs.change_requests.place_documents')<{ id: string; kind: string; markdown: string }>`
    select d.id, d.kind, d.markdown from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${uuidArray([...new Set(places.map((p) => p.documentId))])}::uuid[]) and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
      and d.kind in ('requirements', 'bugfix', 'design', 'tasks', 'contract', 'feature')`
  const anchors = new Map(documents.map((d) => [d.id, sourceAnchorsOf(d.markdown, d.kind)]))
  const out = places.map((p, i): ChangePlace => {
    if (known.has(`${p.documentId} ${p.anchor}`)) return p
    const there = anchors.get(p.documentId)
    if (!there) throw invalid(`body.places.${i}.documentId`, 'must be a document of a spec, or a feature document, of this project')
    if (p.anchor === null) return p
    const found = resolveSourceAnchor(p.anchor, there)
    if (!found) throw invalid(`body.places.${i}.anchor`, 'is not in the document')
    return { ...p, anchor: exactAnchorId(found) }
  })
  // the same place twice says nothing more; what is added has no place, so its words tell it apart
  return [...new Map(out.map((p) => [`${p.documentId} ${p.anchor} ${p.change === 'added' || p.anchor === null ? `${p.change} ${p.words}` : ''}`, p])).values()]
}

async function requireSuggestions(tx: OrgTx, projectId: string, ids: readonly string[], before: readonly string[]): Promise<void> {
  const added = ids.filter((id) => !before.includes(id))
  if (added.length === 0) return
  const rows = await tx.named('specs.change_requests.new_suggestions')<{ id: string }>`
    select s.id from spec_suggestions s join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.id = any(${uuidArray(added)}::uuid[]) and s.status = 'pending'`
  if (rows.length !== added.length) throw invalid('body.suggestionIds', 'must be pending suggestions of this project')
}

async function releaseNamed(tx: OrgTx, projectId: string, releaseId: string): Promise<string> {
  const [row] = await tx.named('specs.change_requests.release')<{ name: string }>`
    select name from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${releaseId} and state = 'frozen' and deleted_at is null`
  if (!row) throw invalid('body.releaseId', 'must be a frozen version of this project')
  return row.name
}

/** The columns `body` changes, checked, with the values they get. */
async function changedColumns(tx: OrgTx, projectId: string, body: Fields, before: Pick<ChangeRequestRow, 'places' | 'suggestionIds'>) {
  const text = async (value: string | null | undefined, max: number) => (value ? await enforceText(tx, value, max) : value)
  const places = body.places ? await checkedPlaces(tx, projectId, body.places, before.places) : undefined
  if (body.suggestionIds) await requireSuggestions(tx, projectId, body.suggestionIds, before.suggestionIds)
  return {
    title: body.title,
    askedBy: body.askedBy,
    why: await text(body.why, L.whyChars),
    what: await text(body.what, L.whatChars),
    risk: await text(body.risk, L.riskChars),
    places,
    suggestionIds: body.suggestionIds,
    release: body.releaseId === undefined ? undefined : body.releaseId === null ? null : { id: body.releaseId, name: await releaseNamed(tx, projectId, body.releaseId) },
    effortDays: body.effortDays,
    cost: body.cost,
    newDate: body.newDate,
    dateStays: body.dateStays,
  }
}

const jsonList = (list: readonly unknown[]) => JSON.stringify(list)

async function insertRequest(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, c: Awaited<ReturnType<typeof changedColumns>> & { title: string }, copiedFrom: Pick<ChangeRequestRow, 'id' | 'number'> | null): Promise<number> {
  const { count, next } = await lockProjectRequests(tx, projectId)
  if (count >= L.perProject) {
    env.onLimit?.('change_requests')
    throw new ApiError('limit_reached', `A project has at most ${L.perProject} change requests.`, { details: { limit: 'change_requests', max: L.perProject } })
  }
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await tx.named('specs.change_requests.insert')`
    insert into change_requests (id, org_id, project_id, number, title, asked_by, why, what, places, suggestion_ids, release_id, release_name, effort_days, cost, currency, new_date, date_stays, risk,
      copied_from, source, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${next}, ${c.title}, ${c.askedBy ?? null}, ${c.why ?? null}, ${c.what ?? null}, ${jsonList(c.places ?? [])}::text::jsonb, ${uuidArray(c.suggestionIds ?? [])}::uuid[],
      ${c.release?.id ?? null}, ${c.release?.name ?? null}, ${c.effortDays ?? null}, ${c.cost?.amount ?? null}, ${c.cost?.currency ?? null}, ${c.newDate ?? null}::date, ${c.dateStays ?? false}, ${c.risk ?? null},
      ${copiedFrom?.id ?? null}, ${actor.source}, ${actor.userId}, ${at}, ${at})`
  await record(tx, env, actor, { id, projectId, number: next }, { verb: 'specs.change_request.created', data: copiedFrom ? { copied_from: changeRequestKey(copiedFrom.number) } : {} })
  return next
}

export async function createRequest(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, body: Fields & { title: string }): Promise<ChangeRequestDetail> {
  requireChangeRequests(env, tx.orgId, actor.userId)
  const columns = await changedColumns(tx, projectId, body, { places: [], suggestionIds: [] })
  const number = await insertRequest(tx, env, actor, projectId, { ...columns, title: body.title }, null)
  return getDetail(tx, env, actor, projectId, number)
}

/** The request, its row locked, once it is in `state`; 404, 409 `conflict` (its state) or 409 `version_conflict`. */
async function locked(tx: OrgTx, projectId: string, number: number, want: { state: 'draft' | 'in_review'; version?: number }): Promise<ChangeRequestRow> {
  const r = await readRequest(tx, projectId, number, { lock: true })
  if (!r) throw new ApiError('not_found')
  requireState(r, want)
  return r
}

function requireState(r: ChangeRequestRow, want: { state: 'draft' | 'in_review'; version?: number }): void {
  if (r.state !== want.state) {
    if (r.state === 'draft') throw refused('not_sent', 'This request was not sent for decision, or somebody took it back.')
    if (r.state === 'in_review') throw refused('not_draft', 'This request was sent for decision: take it back to change it.')
    throw refused('already_decided', 'This request is decided: nothing of it changes any more. To ask again, make a copy.')
  }
  if (want.version !== undefined && r.version !== want.version) throw new ApiError('version_conflict', 'Someone else changed this request since you opened it; nothing was changed.', { details: { version: r.version } })
}

export async function updateRequest(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, number: number, body: z.output<typeof UpdateBody>): Promise<ChangeRequestDetail> {
  requireChangeRequests(env, tx.orgId, actor.userId)
  const r = await locked(tx, projectId, number, { state: 'draft', version: body.version })
  const c = await changedColumns(tx, projectId, body, r)
  const next = {
    title: c.title ?? r.title,
    askedBy: c.askedBy === undefined ? r.askedBy : c.askedBy,
    why: c.why === undefined ? r.why : c.why,
    what: c.what === undefined ? r.what : c.what,
    risk: c.risk === undefined ? r.risk : c.risk,
    places: c.places ?? r.places,
    suggestionIds: c.suggestionIds ?? r.suggestionIds,
    release: c.release === undefined ? (r.releaseId && r.releaseName ? { id: r.releaseId, name: r.releaseName } : null) : c.release,
    effortDays: c.effortDays === undefined ? (r.effortDays === null ? null : Number(r.effortDays)) : c.effortDays,
    cost: c.cost === undefined ? (r.cost !== null && r.currency !== null ? { amount: Number(r.cost), currency: r.currency } : null) : c.cost,
    // one of the two takes the other's place, also when only one of them is sent
    newDate: c.newDate === undefined ? (c.dateStays ? null : r.newDate) : c.newDate,
    dateStays: c.dateStays === undefined ? (c.newDate ? false : r.dateStays) : c.dateStays,
  }
  await tx.named('specs.change_requests.update')`
    update change_requests set title = ${next.title}, asked_by = ${next.askedBy}, why = ${next.why}, what = ${next.what}, risk = ${next.risk}, places = ${jsonList(next.places)}::text::jsonb,
      suggestion_ids = ${uuidArray(next.suggestionIds)}::uuid[], release_id = ${next.release?.id ?? null}, release_name = ${next.release?.name ?? null}, effort_days = ${next.effortDays},
      cost = ${next.cost?.amount ?? null}, currency = ${next.cost?.currency ?? null}, new_date = ${next.newDate}::date, date_stays = ${next.dateStays}, version = version + 1, updated_at = ${new Date(env.now())}
    where org_id = ${tx.orgId} and id = ${r.id}`
  const fields = Object.keys(body).filter((k) => k !== 'version')
  await record(tx, env, actor, r, { verb: 'specs.change_request.updated', data: { fields } })
  return getDetail(tx, env, actor, projectId, number)
}

export async function deleteRequest(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, number: number): Promise<void> {
  requireChangeRequests(env, tx.orgId, actor.userId)
  const r = await locked(tx, projectId, number, { state: 'draft' })
  await tx.named('specs.change_requests.delete')`delete from change_requests where org_id = ${tx.orgId} and id = ${r.id}`
  await record(tx, env, actor, r, { verb: 'specs.change_request.deleted', data: {} })
}

// ---- the effect, and sending ----

const inputOf = (r: ChangeRequestRow, releaseId: string | null) => ({ places: r.places, suggestionIds: r.suggestionIds, releaseId })

/** The effect as it is now, for a draft and beside a sent request's own. A decided request's own is all there is to say. */
export async function effectNow(env: ChangeRequestsEnv, actor: SpecsChangeActor, orgId: string, projectId: string, number: number): Promise<ChangeEffectNow> {
  const { r, releaseId } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readRequest(tx, projectId, number)
      if (!row) throw new ApiError('not_found')
      return { r: row, releaseId: row.releaseId ?? (row.state === 'draft' ? ((await newestFrozen(tx, projectId))?.id ?? null) : null) }
    },
    { userId: actor.userId, name: 'specs.change_requests.effect' },
  )
  const shown = (effect: ChangeEffect) => env.db.withOrg(orgId, (tx) => withoutHidden(tx, effect), { userId: actor.userId, name: 'specs.change_requests.effect' })
  const kept = keptEffect(r)
  if (kept && r.state !== 'in_review') return { effect: await shown(kept), differs: false }
  const effect = await workOutEffect(env, orgId, actor.userId, projectId, inputOf(r, releaseId))
  return { effect: await shown(effect), differs: kept !== null && effectSignature(kept) !== effectSignature(effect) }
}

/** Sends a draft for decision: its effect and the rule that decides are kept as they are now. */
export async function sendRequest(env: ChangeRequestsEnv, actor: SpecsChangeActor, orgId: string, projectId: string, number: number, body: { version: number; outsideUserId: string | null }): Promise<ChangeRequestDetail> {
  requireChangeRequests(env, orgId, actor.userId)
  const scope = { userId: actor.userId, name: 'specs.change_requests.send' }
  const { r, release } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readRequest(tx, projectId, number)
      if (!row) throw new ApiError('not_found')
      requireState(row, { state: 'draft', version: body.version })
      return { r: row, release: row.releaseId && row.releaseName ? { id: row.releaseId, name: row.releaseName } : await newestFrozen(tx, projectId) }
    },
    scope,
  )
  // the live documents are read outside the transaction that writes; the version says that the request is still the same
  const effect = await workOutEffect(env, orgId, actor.userId, projectId, inputOf(r, release?.id ?? null))
  const missing = missingOf(r, env.now())
  if (effect.documents.length === 0 && !missing.includes('places')) missing.push('places')
  if (missing.length > 0) throw new ApiError('change_request_incomplete', undefined, { details: { missing } })
  return env.db.withOrg(
    orgId,
    async (tx) => {
      await locked(tx, projectId, number, { state: 'draft', version: body.version })
      const people = await projectPeople(tx, projectId)
      const outside = body.outsideUserId ? ((await outsideDeciders(tx, projectId)).find((o) => o.id === body.outsideUserId) ?? null) : null
      if (body.outsideUserId && (!outside || env.flagEnabled?.('specs.guests', { orgId, userId: actor.userId }) === false)) {
        throw invalid('body.outsideUserId', 'must be a person from outside who approves a document of this project')
      }
      // suggestions on documents they were not given say nothing to them
      if (outside && !(await canReadTheChange(tx, outside.id, r))) throw new ApiError('change_request_incomplete', undefined, { details: { missing: ['what'] } })
      const rule = outside ? outsideRule(outside.id) : await ruleOf(tx, await settingsOf(tx, projectId))
      if (!outside) {
        const short = shortSteps(rule.steps, (s) => peopleIn(people)(s).map((p) => p.userId), { allowSamePerson: rule.allowSamePerson })[0]
        if (short) throw new ApiError('not_enough_approvers', undefined, { details: { approvers: short.people, required: short.required, ...(short.name ? { step: short.name, stepId: short.stepId } : {}) } })
      }
      const at = new Date(env.now())
      await tx.named('specs.change_requests.send')`
        update change_requests set state = 'in_review', effect = ${JSON.stringify(effect)}::text::jsonb, policy = ${JSON.stringify(rule)}::text::jsonb, release_id = ${release?.id ?? null}, release_name = ${release?.name ?? null},
          outside_user_id = ${outside?.id ?? null}, outside_name = ${outside?.name ?? null}, outside_domain = ${outside?.domain ?? null}, sent_by = ${actor.userId}, sent_at = ${at}, version = version + 1, updated_at = ${at}
        where org_id = ${tx.orgId} and id = ${r.id}`
      const { totals } = effect
      await record(tx, env, actor, r, {
        verb: 'specs.change_request.sent',
        data: { decided_by: outside ? 'outside' : 'project', requirements: totals.changed + totals.added + totals.removed, specs: totals.specs, work_items: totals.workItems, clauses: totals.clauses },
      })
      const sent = (await readRequest(tx, projectId, number))!
      await notifyTurn(tx, env, actor.userId, sent, outside ? { people: [outside.id] } : await askedNow(tx, env, actor.userId, sent, rule, [], people))
      return requestDetail(tx, env, actor, projectId, sent)
    },
    scope,
  )
}

/** The people of the steps that opened (not `wasOpen`) and who have not decided yet, with whoever stands in for them there. */
async function askedNow(tx: OrgTx, env: ChangeRequestsEnv, actorId: string, r: ChangeRequestRow, rule: DecisionRule, verdicts: readonly VerdictRow[], people: readonly ProjectPerson[], wasOpen: ReadonlySet<string> = new Set()): Promise<Asked> {
  const done = new Set(rule.allowSamePerson ? [] : verdicts.flatMap((v) => [v.userId, v.forUserId]))
  const open = progressOf(rule, verdicts).steps.flatMap((s) => (s.state === 'open' && !wasOpen.has(s.step.id) ? [s.step] : []))
  const asked = [...new Set(open.flatMap((step) => peopleIn(people)(step).map((p) => p.userId)))].filter((id) => !done.has(id))
  const roles = new Map(people.map((p) => [p.userId, p.role]))
  const mayAct = (deputyId: string, userId: string) => open.some((step) => deputyMayApprove(step, { userId, role: roles.get(userId) ?? null }, roles.get(deputyId) ?? null))
  return { people: asked, deputies: env.notifier ? await deputiesToTell(tx, asked, r.projectId, deputiesAt(env, tx.orgId), { except: [actorId, ...done], mayAct }) : [] }
}

/** Back to a draft, to change it: what was decided so far goes, and the people it waited for no longer see it. */
export async function takeBackRequest(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, number: number, version: number): Promise<ChangeRequestDetail> {
  requireChangeRequests(env, tx.orgId, actor.userId)
  const r = await locked(tx, projectId, number, { state: 'in_review', version })
  await tx.named('specs.change_requests.forget_verdicts')`delete from change_request_decisions where org_id = ${tx.orgId} and request_id = ${r.id}`
  await tx.named('specs.change_requests.take_back')`
    update change_requests set state = 'draft', effect = null, policy = null, sent_by = null, sent_at = null, outside_user_id = null, outside_name = null, outside_domain = null, version = version + 1, updated_at = ${new Date(env.now())}
    where org_id = ${tx.orgId} and id = ${r.id}`
  await record(tx, env, actor, r, { verb: 'specs.change_request.taken_back', data: {} })
  return getDetail(tx, env, actor, projectId, number)
}

// ---- deciding ----

export interface Decider {
  role: ApprovingRole
  /** An outside person's name and mail domain, kept with the decision. */
  signer?: { name: string; domain: string }
}

/** One person's decision on a locked request that was sent. Returns the request as it is after it. */
export async function decideLocked(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, r: ChangeRequestRow, who: Decider, body: DecideChangeRequestBody): Promise<ChangeRequestRow> {
  requireState(r, { state: 'in_review', version: body.version })
  if (!sourceMayApprove(actor)) throw new ApiError('forbidden', 'An agent or an automation cannot decide a change request.')
  const rule = r.policy!
  const verdicts = (await verdictsOf(tx, [r.id])).get(r.id) ?? []
  const people = who.role === 'guest' ? [] : await projectPeople(tx, r.projectId)
  const me = await actingOn(tx, { userId: actor.userId, role: who.role }, r.projectId, deputiesAt(env, tx.orgId))
  const turn = turnOf(r, verdicts, me, roomIn(rule, people, actor.userId))
  if (!turn) throw notTheirTurn(rule, verdicts, me)
  const { step, forUserId } = turn
  const at = new Date(env.now())
  const verdict: VerdictRow = {
    id: Bun.randomUUIDv7(),
    requestId: r.id,
    stepId: step.id,
    stepName: step.name,
    decision: body.decision,
    reason: await enforceText(tx, body.reason, L.reasonChars),
    userId: actor.userId,
    displayName: null,
    guestDomain: who.signer?.domain ?? null,
    signedName: who.signer?.name ?? null,
    forUserId,
    forName: null,
    asDeputy: forUserId !== null,
    createdAt: at,
  }
  await tx.named('specs.change_requests.verdict')`
    insert into change_request_decisions (id, org_id, project_id, request_id, step_id, step_name, decision, reason, user_id, guest_domain, signed_name, for_user_id, as_deputy, source, created_at)
    values (${verdict.id}, ${tx.orgId}, ${r.projectId}, ${r.id}, ${step.id}, ${step.name}, ${body.decision}, ${verdict.reason}, ${actor.userId}, ${verdict.guestDomain}, ${verdict.signedName}, ${forUserId}, ${verdict.asDeputy}, ${actor.source}, ${at})`
  const all = [...verdicts, verdict]
  const how = { decision: body.decision, outside: who.role === 'guest', ...(forUserId ? { forUserId } : {}) }
  await notifyDoneFor(tx, env, actor.userId, r, body.decision, forUserId, verdict.id)
  if (body.decision === 'accepted' && !progressOf(rule, all).complete) {
    await record(tx, env, actor, r, { verb: 'specs.change_request.approval_given', data: how })
    const before = new Set(progressOf(rule, verdicts).steps.filter((s) => s.state === 'open').map((s) => s.step.id))
    await notifyTurn(tx, env, actor.userId, r, await askedNow(tx, env, actor.userId, r, rule, all, people, before), all.length)
    return r
  }
  await tx.named('specs.change_requests.decide')`
    update change_requests set state = 'decided', decision = ${body.decision}, decided_at = ${at}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${r.id}`
  await record(tx, env, actor, r, { verb: 'specs.change_request.decided', data: how })
  const decided = (await readRequest(tx, r.projectId, r.number))!
  await notifyDecided(tx, env, actor.userId, decided, body.decision, { signedName: who.signer?.name, forUserId })
  return decided
}

function notTheirTurn(rule: DecisionRule, verdicts: readonly VerdictRow[], me: Acting): ApiError {
  if (!rule.steps.some(belongsTo(me))) return new ApiError('forbidden', 'You are not one of the people who decide this request.')
  if (verdicts.some((v) => v.userId === me.userId)) return refused('already_given', 'You have given your decision on this request.')
  if (verdicts.some((v) => v.forUserId === me.userId)) return refused('already_given', 'Your deputy has given their decision on this request for you.')
  if (me.standsInFor.some((p) => verdicts.some((v) => isApprovalOf(v, p.userId)))) return refused('already_given', 'The person you stand in for has given their decision on this request.')
  const waitingFor = openStepNames(progressOf(rule, verdicts))
  return new ApiError('step_not_open', undefined, { details: { waitingFor } })
}

export async function decideRequest(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, number: number, body: DecideChangeRequestBody): Promise<ChangeRequestDetail> {
  requireChangeRequests(env, tx.orgId, actor.userId)
  const { role } = await rightsOn(tx, actor, projectId)
  const r = await readRequest(tx, projectId, number, { lock: true })
  if (!r) throw new ApiError('not_found')
  return requestDetail(tx, env, actor, projectId, await decideLocked(tx, env, actor, r, { role }, body))
}

// ---- after the decision ----

/** An Admin or Owner says that the change of an accepted request is made: for one that reopened nothing, or was made another way. */
export async function finishRequest(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, number: number): Promise<ChangeRequestDetail> {
  requireChangeRequests(env, tx.orgId, actor.userId)
  const r = await readRequest(tx, projectId, number, { lock: true })
  if (!r) throw new ApiError('not_found')
  if (r.state !== 'decided' || r.decision !== 'accepted') throw refused('not_accepted', r.state === 'done' ? 'This request is done already.' : 'Only an accepted request can be done.')
  await finishInTx(tx, env, actor, r, 'person')
  return getDetail(tx, env, actor, projectId, number)
}

/** A new draft with what a decided request says: what a person wrote, the places that are still there and the suggestions that still wait. */
export async function copyRequest(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, number: number): Promise<ChangeRequestDetail> {
  requireChangeRequests(env, tx.orgId, actor.userId)
  const r = await readRequest(tx, projectId, number)
  if (!r) throw new ApiError('not_found')
  if (r.decision === null) throw refused('not_decided', 'This request is not decided yet: change it itself.')
  const { suggestions, documents } = await requestJson(tx, r, [], false)
  const there = new Set(documents.map((d) => d.id))
  const next = await insertRequest(
    tx,
    env,
    actor,
    projectId,
    {
      title: r.title,
      askedBy: r.askedBy,
      why: r.why,
      what: r.what,
      risk: r.risk,
      places: r.places.filter((p) => there.has(p.documentId)),
      suggestionIds: suggestions.filter((s) => s.state === 'pending' && there.has(s.documentId)).map((s) => s.id),
      release: null,
      effortDays: r.effortDays === null ? null : Number(r.effortDays),
      cost: r.cost !== null && r.currency !== null ? { amount: Number(r.cost), currency: r.currency } : null,
      newDate: r.newDate,
      dateStays: r.dateStays,
    },
    r,
  )
  return getDetail(tx, env, actor, projectId, next)
}

// ---- settings ----

export async function updateSettings(tx: OrgTx, env: ChangeRequestsEnv, actor: SpecsChangeActor, projectId: string, { expected, ...next }: SetChangeRequestSettingsBody): Promise<ChangeRequestSettings> {
  requireChangeRequests(env, tx.orgId, actor.userId)
  if (actor.source !== 'person') throw new ApiError('forbidden', 'Only a person can change who decides.')
  const current = await readSettings(tx, projectId, { forUpdate: true })
  if (!current) throw new ApiError('not_found')
  requireUnchanged(expected, current)
  if (next.templateId && next.templateId !== current.templateId) {
    const found = await tx.named('specs.change_requests.settings_template')`select 1 from approval_policy_templates where org_id = ${tx.orgId} and id = ${next.templateId}`
    if (found.length === 0) throw invalid('body.templateId', 'must be an approval template of this organisation')
  }
  const fields = (['required', 'templateId'] as const).filter((k) => next[k] !== current[k])
  if (fields.length === 0) return current
  const [row] = await tx.named('specs.change_requests.settings_update')<{ settings: unknown }>`
    update spec_projects set settings = jsonb_set(settings, '{changeRequests}', ${JSON.stringify(next)}::text::jsonb), updated_at = greatest(updated_at, ${new Date(env.now())})
    where org_id = ${tx.orgId} and id = ${projectId} returning settings`
  await recordSpecsEvent(tx, env.events, {
    projectId,
    verb: 'specs.change_request.settings_changed',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { project_id: projectId, fields: fields.map((f) => (f === 'required' ? ('required' as const) : ('template' as const))), required: next.required, template_id: next.templateId },
    meta: actor.meta,
  })
  return changeRequestSettingsOf(row?.settings)
}
