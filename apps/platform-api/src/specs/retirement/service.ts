/**
 * IMP-11: retiring a feature (docs/specs/features.md): the plan with its reason, day, approver and the people it touches, the
 * decision, the day itself, and bringing the feature back.
 *
 * - A feature has at most one plan that is not over. Making one makes a Quick spec that holds the work, linked to the feature,
 *   and asks for its impact report. The approver is somebody who may approve in the project, and never whoever asked, unless
 *   nobody else may. Another reason, day, replacement or approver asks again.
 * - On its day (UTC; `job.ts`), or at once when it was approved later, the feature is retired: `spec_documents.retired_at` leaves
 *   it out of what the product does today, `lock` keeps its text as it was, its sub-features move up as when it is deleted, and
 *   the demands its rules answer are open again. Nothing is deleted.
 * - Bringing it back puts it where it was, as far as that is still there, and keeps the plan as history. It works while the kill
 *   switch is off.
 * - Every change holds the project's row and the document's. Audit entries and activity hold ids and codes, never a reason, a
 *   note, or who is touched.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import {
  FEATURE_TREE_MAX_DEPTH,
  RETIREMENT_LIMITS,
  RETIREMENT_PARTS,
  type BringFeatureBackBody,
  type ChangeRetirementBody,
  type DecideRetirementBody,
  type DecideRetirementWorkBody,
  type MakeRetirementItemsBody,
  type PlanRetirementBody,
  type RetirementChange,
  type RetirementRefusal,
} from '@nexgile/platform-client'
import { RETIREMENT_TEXTS, type RetirementTexts } from '@nexgile/spec-model/retirement'
import { ApiError } from '../../http/errors.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { eventActor, recordSpecsEvent, type SpecsEvent, type SpecsEventContext } from '../activity.ts'
import { allowedSpecsActions, findLiveProject, projectPeople, readOnlyRow } from '../authz.ts'
import { refuseChangedSince } from '../changed-since.ts'
import { notifyRightsChanged } from '../collab/rights.ts'
import { followDeletedDocuments } from '../demands/link-rows.ts'
import { deputiesToTell, standsInFor, type DeputiesAt } from '../deputies/store.ts'
import { arrangeFeatures, lastPlace, liftChildren, liveFeatures } from '../feature-tree.ts'
import { setSpecFeatures, specFeatures } from '../features.ts'
import { fullDepthOf } from '../full-depth.ts'
import { askForReport } from '../impact/ask.ts'
import { isPersonal } from '../parity/service.ts'
import { checkRoom, documentCounts, requireProjectDoc, type ProjectDocRow } from '../project-docs.ts'
import { createSpec, getSpecRow, touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { projectWritingStandard } from '../templates.ts'
import { uuidArray } from '../work-items/rules.ts'
import { createWorkItem, type WorkItemsContext } from '../work-items/service.ts'
import * as store from './store.ts'
import type { RetirementRow } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

/** What telling people of a plan needs. */
export interface RetirementTelling {
  notifier: SpecsNotifier
  deputies: (orgId: string) => DeputiesAt
}
export interface RetirementEnv extends RetirementTelling {
  queue: Pick<JobQueue, 'enqueue'>
  impactOn: boolean
}

export const dayOf = (at: Date | number): string => new Date(at).toISOString().slice(0, 10)

const refused = (reason: RetirementRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const changedMeanwhile = (version?: number) => refused('retirement_changed', 'The plan was changed meanwhile: look at it again.', version === undefined ? {} : { version })
const wrongState = (message: string) => refused('retirement_state', message)

interface Open {
  doc: ProjectDocRow
  plan: RetirementRow
  at: Date
}

/** The feature, with its project held. */
async function heldFeature(tx: OrgTx, documentId: string): Promise<ProjectDocRow> {
  const doc = await requireProjectDoc(tx, documentId, { lock: true })
  if (doc.kind !== 'feature') throw refused('not_feature', 'Only a feature can be retired.')
  return doc
}

/** The plan somebody looked at, held for a change; `editor`: whoever has to be allowed to edit the project's documents. */
async function heldPlan(tx: OrgTx, ctx: Pick<SpecsContext, 'now'>, documentId: string, version?: number, editor?: SpecsChangeActor): Promise<Open> {
  const doc = await heldFeature(tx, documentId)
  if (editor && !(await mayEditProject(tx, editor.userId, doc.projectId))) throw new ApiError('forbidden')
  const plan = await store.currentPlan(tx, doc.id)
  if (!plan) throw version === undefined ? wrongState('Nobody has planned to retire this feature.') : changedMeanwhile()
  if (version !== undefined && plan.version !== version) throw changedMeanwhile(plan.version)
  return { doc, plan, at: new Date(ctx.now()) }
}

const said = (tx: OrgTx, ctx: SpecsEventContext, who: Pick<SpecsEvent, 'source' | 'actorUserId'>, doc: Pick<ProjectDocRow, 'id' | 'projectId'>, change: RetirementChange, meta?: SpecsEvent['meta']) =>
  recordSpecsEvent(tx, ctx, {
    projectId: doc.projectId,
    verb: 'specs.feature_retirement.changed',
    objectType: 'spec_document',
    objectId: doc.id,
    documentId: doc.id,
    ...who,
    data: { project_id: doc.projectId, change },
    meta,
  })

// ── who may ──────────────────────────────────────────────────────────────────

interface Approver {
  userId: string
  name: string | null
}

/** Whoever may approve in the project, by name. */
export async function approversOf(tx: OrgTx, projectId: string): Promise<Approver[]> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return []
  const people = [...(await projectPeople(tx, project)).values()].filter((p) => p.actions.has('phase.approve'))
  return people.map((p) => ({ userId: p.id, name: p.name })).sort((a, b) => compareNames(a.name, b.name) || a.userId.localeCompare(b.userId))
}

/** Whether `userId` may approve what they asked for: in a personal space, or when nobody else may approve. */
export async function mayApproveOwn(tx: OrgTx, approvers: readonly Approver[], userId: string): Promise<boolean> {
  return approvers.every((p) => p.userId === userId) || (await isPersonal(tx))
}

/** Whether the person may answer the plan now, and for whom they stand in. */
export async function answersFor(tx: OrgTx, plan: Pick<RetirementRow, 'projectId' | 'approverId' | 'askedBy'>, userId: string, at: DeputiesAt): Promise<{ may: boolean; own: boolean; standsInFor: { userId: string; name: string | null } | null }> {
  const no = { may: false, own: false, standsInFor: null }
  const approvers = await approversOf(tx, plan.projectId)
  if (plan.approverId === null || !approvers.some((p) => p.userId === plan.approverId)) return no
  const absent = plan.approverId === userId ? null : (await standsInFor(tx, userId, plan.projectId, at)).find((p) => p.userId === plan.approverId)
  if (absent === undefined) return no
  if (plan.askedBy === userId && !(await mayApproveOwn(tx, approvers, userId))) return { ...no, own: true }
  return { may: true, own: false, standsInFor: absent && { userId: absent.userId, name: absent.displayName } }
}

/** Whether the person may edit the documents of the project: what a retired feature, whose text nobody edits, asks for. */
export async function mayEditProject(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return false
  const { allowed, areas } = await allowedSpecsActions(tx, { userId }, project)
  return !areas && allowed.includes('document.edit')
}

async function checkApprover(tx: OrgTx, projectId: string, askedBy: string, approverId: string): Promise<string> {
  const userId = approverId.toLowerCase()
  const approvers = await approversOf(tx, projectId)
  if (!approvers.some((p) => p.userId === userId)) throw invalid('body.approverId', 'is not a person who may approve in this project')
  if (userId === askedBy && !(await mayApproveOwn(tx, approvers, askedBy))) throw refused('retirement_own', 'Somebody else has to approve it.')
  return userId
}

// ── the plan ─────────────────────────────────────────────────────────────────

function checkDay(day: string, at: Date): string {
  const today = dayOf(at)
  if (day < today) throw invalid('body.retireOn', 'must not be in the past')
  if (day > `${Number(today.slice(0, 4)) + RETIREMENT_LIMITS.years}${today.slice(4)}`) throw invalid('body.retireOn', `must be at most ${RETIREMENT_LIMITS.years} years away`)
  return day
}

async function checkReplacement(tx: OrgTx, doc: ProjectDocRow, id: string | null): Promise<{ id: string; title: string } | null> {
  if (id === null) return null
  const found = id.toLowerCase() === doc.id ? null : await store.featureRef(tx, id, { liveIn: doc.projectId })
  if (!found) throw invalid('body.replacedById', 'is not another live feature of this project')
  return found
}

const chars = (text: string, max: number) => Array.from(text).slice(0, max).join('')
const textsOf = async (tx: OrgTx, projectId: string): Promise<RetirementTexts> => RETIREMENT_TEXTS[(await projectWritingStandard(tx, projectId)).language]

const isSlugTaken = (err: unknown): boolean => err instanceof ApiError && err.code === 'conflict' && (err.details as { reason?: unknown } | undefined)?.reason === 'slug_taken'
const NAMES_TRIED = 50

/** The spec that holds the work of retiring the feature. The one of a plan that was refused or withdrawn is taken up again. */
async function specFor(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, doc: ProjectDocRow, body: PlanRetirementBody, replacement: string | null): Promise<{ id: string; parts: RetirementRow['parts'] }> {
  const [last] = await store.earlierPlans(tx, doc.id, 1)
  if (last?.specId && last.state !== 'brought_back') {
    const spec = await getSpecRow(tx, last.specId, { forUpdate: true })
    if (spec && (await store.isUnfinished(tx, spec.id))) {
      const linked = (await specFeatures(tx, spec.id)).map((f) => f.id)
      if (!linked.includes(doc.id)) await setSpecFeatures(tx, ctx, actor, spec.id, [...linked, doc.id])
      return { id: spec.id, parts: last.parts }
    }
  }
  const texts = await textsOf(tx, doc.projectId)
  const lines = [[texts.reason, body.reason], [texts.day, body.retireOn], [texts.replacedBy, replacement], [texts.touched, body.touched], [texts.told, body.told]] as const
  const description = lines.flatMap(([label, value]) => (value ? [`${label}: ${value}`] : [])).join('\n\n')
  for (let n = 1; ; n++) {
    const end = n === 1 ? '' : ` ${n}`
    try {
      const { spec } = await createSpec(tx, ctx, actor, doc.projectId, { name: `${chars(texts.spec(doc.title), ctx.limits.maxTitleChars - end.length)}${end}`, type: 'feature', flow: 'quick', description })
      await setSpecFeatures(tx, ctx, actor, spec.id, [doc.id])
      return { id: spec.id, parts: {} }
    } catch (err) {
      if (!isSlugTaken(err) || n >= NAMES_TRIED) throw err
    }
  }
}

export async function planRetirement(tx: OrgTx, ctx: SpecsContext, env: RetirementEnv, actor: SpecsChangeActor, documentId: string, body: PlanRetirementBody): Promise<void> {
  const doc = await heldFeature(tx, documentId)
  if (doc.retiredAt || (await store.currentPlan(tx, doc.id))) throw refused('retirement_planned', 'There is a plan to retire this feature already.')
  const at = new Date(ctx.now())
  const retireOn = checkDay(body.retireOn, at)
  const replacement = await checkReplacement(tx, doc, body.replacedById)
  const approverId = await checkApprover(tx, doc.projectId, actor.userId, body.approverId)
  const spec = await specFor(tx, ctx, actor, doc, body, replacement?.title ?? null)
  const plan: RetirementRow = {
    id: Bun.randomUUIDv7(),
    projectId: doc.projectId,
    documentId: doc.id,
    version: 1,
    state: 'waiting',
    reason: body.reason,
    retireOn,
    replacedBy: replacement?.id ?? null,
    touched: body.touched,
    told: body.told,
    approverId,
    specId: spec.id,
    parts: spec.parts,
    askedBy: actor.userId,
    askedAt: at,
    ...UNDECIDED,
    retiredAt: null,
    backBy: null,
    backAt: null,
    backReason: null,
  }
  await store.insertPlan(tx, plan, at)
  await said(tx, ctx, eventActor(actor), doc, 'planned', actor.meta)
  if (env.impactOn) await askForReport(tx, env.queue, ctx, actor, { id: spec.id, projectId: doc.projectId }, { wake: false, names: [], at })
  await tell(tx, env, doc, plan, 'asked', actor.userId)
}

const UNDECIDED = { decidedBy: null, decidedFor: null, decidedAt: null, decisionNote: null } as const

export async function changeRetirement(tx: OrgTx, ctx: SpecsContext, env: RetirementTelling, actor: SpecsChangeActor, documentId: string, body: ChangeRetirementBody): Promise<void> {
  const { doc, plan, at } = await heldPlan(tx, ctx, documentId, body.version)
  if (plan.state === 'retired') throw wrongState('The feature is retired: bring it back to plan it anew.')
  const next: RetirementRow = {
    ...plan,
    reason: body.reason ?? plan.reason,
    retireOn: body.retireOn === undefined || body.retireOn === plan.retireOn ? plan.retireOn : checkDay(body.retireOn, at),
    replacedBy: body.replacedById === undefined || body.replacedById?.toLowerCase() === plan.replacedBy ? plan.replacedBy : ((await checkReplacement(tx, doc, body.replacedById))?.id ?? null),
    touched: body.touched ?? plan.touched,
    told: body.told ?? plan.told,
    approverId: body.approverId?.toLowerCase() ?? plan.approverId,
  }
  const asksAgain = (['reason', 'retireOn', 'replacedBy', 'approverId'] as const).some((k) => next[k] !== plan[k])
  if (asksAgain) {
    // an approver who has left, or may not approve any more, is named anew first
    if (next.approverId === null) throw invalid('body.approverId', 'names nobody')
    Object.assign(next, UNDECIDED, { state: 'waiting', approverId: await checkApprover(tx, doc.projectId, actor.userId, next.approverId), askedBy: actor.userId, askedAt: at })
  }
  const written = await store.writePlan(tx, next, at)
  await said(tx, ctx, eventActor(actor), doc, asksAgain ? 'asked_again' : 'changed', actor.meta)
  if (asksAgain) await tell(tx, env, doc, written, 'asked', actor.userId)
}

export async function withdrawRetirement(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, version: number): Promise<void> {
  const { doc, plan, at } = await heldPlan(tx, ctx, documentId, version)
  if (plan.state === 'retired') throw wrongState('The feature is retired: bring it back instead.')
  await store.writePlan(tx, { ...plan, state: 'withdrawn' }, at)
  await said(tx, ctx, eventActor(actor), doc, 'withdrawn', actor.meta)
}

/** The approver's answer. Approved on its day or later, the feature is retired at once. Answers whether it is retired now. */
export async function decideRetirement(tx: OrgTx, ctx: SpecsContext, env: RetirementTelling, actor: SpecsChangeActor, documentId: string, body: DecideRetirementBody): Promise<{ retired: boolean }> {
  const { doc, plan, at } = await heldPlan(tx, ctx, documentId, body.version)
  if (plan.state !== 'waiting') throw wrongState('The plan was answered already.')
  const { may, own, standsInFor: absent } = await answersFor(tx, plan, actor.userId, env.deputies(tx.orgId))
  if (own) throw refused('retirement_own', 'You asked for it: somebody else has to approve it.')
  if (!may) throw new ApiError('forbidden', 'Only the approver of the plan answers it.')
  const approved = body.decision === 'approve'
  const next = await store.writePlan(
    tx,
    { ...plan, state: approved ? 'approved' : 'refused', decidedBy: actor.userId, decidedFor: absent?.userId ?? null, decidedAt: at, decisionNote: body.note ?? null },
    at,
  )
  await said(tx, ctx, eventActor(actor), doc, approved ? 'approved' : 'refused', actor.meta)
  const retired = approved && next.retireOn <= dayOf(at)
  if (retired) await retireNow(tx, ctx, env, eventActor(actor), doc, next, at)
  else await tell(tx, env, doc, next, approved ? 'approved' : 'refused', actor.userId)
  return { retired }
}

// ── the day ──────────────────────────────────────────────────────────────────

/** Retires the feature. The caller holds the project and the document. */
async function retireNow(tx: OrgTx, ctx: SpecsEventContext, env: RetirementTelling, who: Pick<SpecsEvent, 'source' | 'actorUserId'>, doc: ProjectDocRow, plan: RetirementRow, at: Date): Promise<void> {
  await store.writePlan(tx, { ...plan, state: 'retired', retiredAt: at }, at)
  await tx.named('specs.retirement.retire')`update spec_documents set retired_at = ${at}, lock = 'approved' where org_id = ${tx.orgId} and id = ${doc.id}`
  // DGN-5: how it works inside leaves the product with it
  if (fullDepthOf(tx.orgId)) {
    await tx.named('specs.retirement.retire_design')`
      update spec_documents set retired_at = ${at}, lock = 'approved' where org_id = ${tx.orgId} and design_feature_id = ${doc.id} and deleted_at is null and retired_at is null`
  }
  await liftChildren(tx, doc.id)
  await followDeletedDocuments(tx, ctx, who, { documentId: doc.id }, true)
  await recordSpecsEvent(tx, ctx, { projectId: doc.projectId, verb: 'specs.feature_retirement.retired', objectType: 'spec_document', objectId: doc.id, documentId: doc.id, ...who, data: { project_id: doc.projectId } })
  // open editors of its text are read again, and can only read from now on
  await notifyRightsChanged(tx, doc.projectId)
  await touchProject(tx, doc.projectId, at)
  await tell(tx, env, doc, plan, 'retired', who.actorUserId ?? null)
}

/** The job's part for one plan whose day has come: whether the feature was retired. */
export async function retireDue(tx: OrgTx, ctx: SpecsEventContext, env: RetirementTelling, planId: string, at: Date): Promise<boolean> {
  const [due] = await tx.named('specs.retirement.due_document')<{ documentId: string }>`
    select r.document_id as "documentId" from feature_retirements r
      join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null and d.retired_at is null
      join spec_projects p on p.org_id = r.org_id and p.id = r.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
    where r.org_id = ${tx.orgId} and r.id = ${planId} and r.state = 'approved' and r.retire_on <= ${dayOf(at)}::date`
  if (!due) return false
  const doc = await heldFeature(tx, due.documentId)
  const plan = await store.currentPlan(tx, doc.id)
  // withdrawn, or put off, while this waited for the project
  if (plan?.id !== planId || plan.state !== 'approved' || plan.retireOn > dayOf(at)) return false
  await retireNow(tx, ctx, env, { source: 'system', actorUserId: null }, doc, plan, at)
  return true
}

/** Puts a retired feature back where it was: under its parent while that is there and has room below it, else last at the top. */
export async function bringBack(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, body: BringFeatureBackBody): Promise<void> {
  const { doc, plan, at } = await heldPlan(tx, ctx, documentId, body.version, actor)
  if (plan.state !== 'retired') throw wrongState('The feature is not retired.')
  const [design] = await tx.named('specs.retirement.retired_design')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and design_feature_id = ${doc.id} and deleted_at is null and retired_at is not null`
  const counts = await documentCounts(tx, doc.projectId)
  checkRoom(ctx, counts, 1, 'feature')
  if (design) checkRoom(ctx, counts, 1, 'design')
  const [stored] = await tx.named('specs.retirement.place')<{ parentId: string | null }>`select parent_id as "parentId" from spec_documents where org_id = ${tx.orgId} and id = ${doc.id}`
  const parent = stored?.parentId ? arrangeFeatures(await liveFeatures(tx, doc.projectId)).find((f) => f.id === stored.parentId) : undefined
  const keepsPlace = !stored?.parentId || (parent !== undefined && parent.level < FEATURE_TREE_MAX_DEPTH)
  await tx.named('specs.retirement.bring_back')`update spec_documents set retired_at = null, lock = 'none' where org_id = ${tx.orgId} and id = any(${uuidArray([doc.id, ...(design ? [design.id] : [])])}::uuid[])`
  if (!keepsPlace) await tx.named('specs.retirement.to_top')`update spec_documents set parent_id = null, position = ${await lastPlace(tx, doc.projectId, doc.id)} where org_id = ${tx.orgId} and id = ${doc.id}`
  await store.writePlan(tx, { ...plan, state: 'brought_back', backBy: actor.userId, backAt: at, backReason: body.reason }, at)
  await followDeletedDocuments(tx, ctx, eventActor(actor), { documentId: doc.id }, false)
  await recordSpecsEvent(tx, ctx, {
    projectId: doc.projectId,
    verb: 'specs.feature_retirement.brought_back',
    objectType: 'spec_document',
    objectId: doc.id,
    documentId: doc.id,
    ...eventActor(actor),
    data: { project_id: doc.projectId },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, doc.projectId)
  await touchProject(tx, doc.projectId, at)
}

// ── what the feature still has ───────────────────────────────────────────────

export async function decideWork(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, body: DecideRetirementWorkBody): Promise<void> {
  const { doc, plan, at } = await heldPlan(tx, ctx, documentId, undefined, actor)
  const id = body.id.toLowerCase()
  if (!(await store.isOpenWork(tx, doc.id, plan.specId, body.kind, id))) throw new ApiError('not_found', 'This is not open work on the feature.')
  if (body.expectedUpdatedAt !== undefined) {
    const now = (await store.workAnswers(tx, plan.id)).find((a) => (body.kind === 'spec' ? a.specId : a.workItemId) === id)
    refuseChangedSince(body.expectedUpdatedAt, now?.decidedAt)
  }
  await store.writeAnswer(tx, plan, body.kind === 'spec' ? { specId: id } : { workItemId: id }, body.decision && { decision: body.decision, note: body.note ?? null, by: actor.userId, at })
  await said(tx, ctx, eventActor(actor), doc, 'work_decided', actor.meta)
}

/** Makes the work item of each part that has none. */
export async function makeItems(tx: OrgTx, ctx: SpecsContext, items: WorkItemsContext, actor: SpecsChangeActor, documentId: string, body: MakeRetirementItemsBody): Promise<void> {
  const { doc, plan, at } = await heldPlan(tx, ctx, documentId, undefined, actor)
  const there = await store.itemViews(tx, Object.values(plan.parts))
  const missing = RETIREMENT_PARTS.filter((part) => body.parts.includes(part) && !there.has(plan.parts[part] ?? ''))
  if (missing.length === 0) return
  const texts = await textsOf(tx, doc.projectId)
  const spec = plan.specId ? await getSpecRow(tx, plan.specId) : null
  const parts = { ...plan.parts }
  for (const part of missing) {
    const { item, todo } = texts.parts[part]
    const made = await createWorkItem(tx, items, actor, doc.projectId, { title: item(doc.title), type: 'chore', description: { purpose: todo }, ...(spec ? { specId: spec.id } : {}) } as never)
    parts[part] = made.id
  }
  await store.writePlan(tx, { ...plan, parts }, at)
  await said(tx, ctx, eventActor(actor), doc, 'items_made', actor.meta)
}

// ── telling people ───────────────────────────────────────────────────────────

/** Tells the approver that a plan waits, or whoever asked how it was answered; both on the day. Never the person who did it. */
async function tell(tx: OrgTx, env: RetirementTelling, doc: ProjectDocRow, plan: RetirementRow, what: 'asked' | 'approved' | 'refused' | 'retired', actorId: string | null): Promise<void> {
  const to = what === 'asked' ? [plan.approverId] : what === 'retired' ? [plan.askedBy, plan.approverId] : [plan.askedBy]
  const recipients = [...new Set(to)].filter((id): id is string => id !== null && id !== actorId)
  const [project] = await tx.named('specs.retirement.project_key')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${doc.projectId}`
  const payload = { projectId: doc.projectId, projectKey: project!.key, documentId: doc.id, name: doc.name!, title: doc.title, what, day: plan.retireOn }
  const send = (people: string[], why: { standsInFor?: string | null } = {}) =>
    env.notifier.notify(tx, {
      type: 'specs.feature_retirement.changed',
      orgId: tx.orgId,
      recipients: people,
      payload: { ...payload, ...why },
      dedupeKey: `feature-retirement:${plan.id}:${what}:${plan.version}`,
    })
  if (recipients.length > 0) await send(recipients)
  if (what !== 'asked') return
  for (const deputy of await deputiesToTell(tx, recipients, doc.projectId, env.deputies(tx.orgId), { except: [actorId, plan.askedBy] })) await send([deputy.userId], { standsInFor: deputy.forName })
}
