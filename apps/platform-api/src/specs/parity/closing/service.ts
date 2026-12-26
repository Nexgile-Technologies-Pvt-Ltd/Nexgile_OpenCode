/**
 * RPL-9: closing the old system of a parity plan (docs/specs/close-old-system.md): the list of what has to be done, the
 * proof of each point, closing itself, and what comes years later.
 *
 * - Every change holds the list's row. Each point and each date has a version: who changes one that somebody else changed
 *   since is refused (409 `version_conflict`). Everything that changes a point makes another version of the list too, so
 *   nobody closes a system on a list they did not see.
 * - A proof is a sentence, a link or a file. Data that is kept and data that was deleted need a second person who looked at
 *   it, and never the one who gave the proof; a new proof has to be looked at again. A personal space has nobody else.
 * - Closing needs an owner or admin of both projects, and a reason while a point is open. From then on the old system's
 *   project can only be read (`specs/authz.ts`), and the points stay as they are; a proof that was missing can still come.
 * - Each kind of data that is kept gets two dates then: reading a sample every year, and deleting it at its end. A date
 *   asks a role, so that it finds somebody after the first owner has left (`reminders.ts`).
 * - Audit entries and activity hold ids, codes and counts, never a name, a proof or a reason.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CLOSING_LIMITS,
  needsSecondPerson,
  WORK_ITEM_LIMITS,
  type AcceptClosingProposalBody,
  type AddClosingDateBody,
  type AddClosingPointBody,
  type CloseSystemBody,
  type ClosingChange,
  type ClosingProposedPoint,
  type ClosingRefusal,
  type DoneClosingDateBody,
  type MakeClosingItemsBody,
  type ProveClosingPointBody,
  type UpdateClosingDateBody,
  type UpdateClosingPointBody,
} from '@nexgile/platform-client'
import { CLOSING_TEMPLATE_KINDS, CLOSING_TEXTS, nextDue, yearsLater, type ClosingTexts } from '@nexgile/spec-model/closing'
import { planOf as nightOf } from '@nexgile/spec-model/job-plan'
import { ApiError } from '../../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../../activity.ts'
import { readyAttachmentsOf } from '../../attachments.ts'
import { allowedSpecsActions, effectiveRole, findLiveProject, heldActionsOn } from '../../authz.ts'
import { notifyRightsChanged } from '../../collab/rights.ts'
import { jobsOf, mapOf } from '../../config-tables/jobs.ts'
import { tablesOf } from '../../config-tables/store.ts'
import { componentDefinitions, listComponents } from '../../design-docs/registry.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../../store.ts'
import { writingStandardOf } from '../../templates.ts'
import { createWorkItem, type WorkItemsContext } from '../../work-items/service.ts'
import { viewerOf } from '../reads.ts'
import { isPersonal } from '../service.ts'
import { readPlan, type PlanRow } from '../sync.ts'
import { detailsFor, newPoint, takeOver } from './fill.ts'
import * as store from './store.ts'
import type { CheckRow, ClosingRow, DateRow, PointRow } from './store.ts'

const DAY_MS = 86_400_000
/** On the first islands to see it, a day begins 14 hours before it does in UTC. */
const FIRST_ISLANDS_MS = 14 * 3_600_000
export const dayOf = (at: Date | number): string => new Date(at).toISOString().slice(0, 10)

const refused = (reason: ClosingRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const stale = (version: number) => new ApiError('version_conflict', undefined, { details: { version } })
const isClosed = () => refused('closing_closed', 'The system is closed: its list stays as it is. Open it again to change it.')

interface Open {
  plan: PlanRow
  closing: ClosingRow
  points: PointRow[]
  at: Date
}

async function planOf(tx: OrgTx, projectId: string, planId: string): Promise<PlanRow> {
  const plan = await readPlan(tx, projectId, planId)
  if (!plan) throw new ApiError('not_found')
  return plan
}

/** The list, locked for a change, with its points. */
async function open(tx: OrgTx, ctx: Pick<SpecsContext, 'now'>, projectId: string, planId: string): Promise<Open> {
  const plan = await planOf(tx, projectId, planId)
  const closing = await store.readClosing(tx, plan.id, { lock: true })
  if (!closing) throw new ApiError('not_found', 'Nobody has started the list for closing this system.')
  return { plan, closing, points: await store.readPoints(tx, closing.id), at: new Date(ctx.now()) }
}

const said = (tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, closing: Pick<ClosingRow, 'planId' | 'projectId'>, change: ClosingChange, points?: number) =>
  recordSpecsEvent(tx, ctx, {
    projectId: closing.projectId,
    verb: 'specs.closing.changed',
    objectType: 'parity_plan',
    objectId: closing.planId,
    ...eventActor(actor),
    data: { project_id: closing.projectId, change, ...(points === undefined ? {} : { points }) },
    meta: actor.meta,
  })

/** The points whose proof is there: a file that was uploaded, and a second person where one is needed. */
export async function doneOf(tx: OrgTx, points: readonly PointRow[]): Promise<{ done: (p: PointRow) => boolean; hasProof: (p: PointRow) => boolean; files: Awaited<ReturnType<typeof readyAttachmentsOf>> }> {
  const files = await readyAttachmentsOf(tx, 'closing_point', points.filter((p) => p.proofKind === 'file').map((p) => p.id))
  const alone = await isPersonal(tx)
  const hasProof = (p: PointRow) => p.proofKind !== null && (p.proofKind !== 'file' || (files.get(p.id)?.length ?? 0) > 0)
  return { hasProof, done: (p) => hasProof(p) && (alone || !needsSecondPerson(p.kind) || p.secondAt !== null), files }
}

async function textsOf(tx: OrgTx, projectId: string): Promise<ClosingTexts> {
  const [row] = await tx.named('specs.closing.language')<{ settings: unknown }>`select settings from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return CLOSING_TEXTS[writingStandardOf(row?.settings).language]
}

const chars = (text: string, max: number) => Array.from(text).slice(0, max).join('')
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
/** A text a person wrote elsewhere, as it fits here; null when nothing is left. */
const fitted = (text: string | null | undefined, max: number) => chars((text ?? '').trim(), max).trim() || null

// ---- the list ----

/** What the old system's documents say in a form that is read: the sheets of the systems it talks to (DSI-3). */
async function knownPoints(tx: OrgTx, plan: PlanRow, texts: ClosingTexts, others: number): Promise<PointRow[]> {
  if (!plan.oldProjectId) return []
  const sheets = (await listComponents(tx, plan.oldProjectId, { integrations: true })).filter((c) => c.kind === 'integration')
  const seen = new Set<string>()
  const out: PointRow[] = []
  for (const { name, documentId } of sheets.slice(0, CLOSING_LIMITS.points - CLOSING_TEMPLATE_KINDS.length - others)) {
    if (seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    const sheet = (await componentDefinitions(tx, plan.oldProjectId, name, { integrations: true })).find((d) => d.documentId === documentId)?.details
    if (sheet?.kind !== 'integration') continue
    const lines = [sheet.purpose, sheet.contract && `${texts.contract}: ${sheet.contract}`, sheet.contractEnd && `${texts.contractEnd}: ${sheet.contractEnd}`, sheet.costs && `${texts.costs}: ${sheet.costs}`]
    out.push(
      newPoint({
        kind: 'interface',
        madeBy: 'project',
        name,
        note: fitted(lines.filter(Boolean).join('\n'), CLOSING_LIMITS.noteChars),
        unknown: sheet.contact ? null : texts.nobodyThere,
        details: detailsFor('interface', { otherSide: fitted(sheet.contact, CLOSING_LIMITS.detailChars) }),
        sources: [{ documentId, quote: '' }],
      }),
    )
  }
  return out
}

/** Points that the night of the old system starts with; a night of more chains has one point for each plan. */
const JOB_POINTS = 50

/** The jobs of the old system's imported plans (DBR-6): a point for each chain, and one for the jobs that stand alone. */
async function knownJobs(tx: OrgTx, plan: PlanRow): Promise<PointRow[]> {
  if (!plan.oldProjectId) return []
  const out: PointRow[] = []
  for (const table of (await tablesOf(tx, plan.oldProjectId)).filter((t) => t.kind === 'jobs')) {
    const { jobs, chains } = nightOf(await jobsOf(tx, table))
    const alone = jobs.filter((job) => job.chain === null).map((job) => job.name)
    const groups = [...chains.map((chain) => chain.jobs), alone].filter((names) => names.length > 0)
    const map = await mapOf(tx, table)
    for (const names of out.length + groups.length <= JOB_POINTS ? groups : [jobs.map((job) => job.name)]) {
      if (out.length === JOB_POINTS) break
      const some = names.length > 3 ? [...names.slice(0, 3), '…'] : names
      const name = fitted(oneLine(`${table.name}: ${some.join(', ')}`), CLOSING_LIMITS.nameChars)
      if (name) out.push(newPoint({ kind: 'job', madeBy: 'project', name, note: fitted(names.join(', '), CLOSING_LIMITS.noteChars), sources: map ? [{ documentId: map.id, quote: '' }] : [] }))
    }
  }
  return out
}

/** Starts the list with the usual points, and what the old system's project knows. Pressed twice, it starts once. */
export async function startClosing(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, opts: { sheets: boolean; jobs: boolean }): Promise<void> {
  const plan = await planOf(tx, projectId, planId)
  const at = new Date(ctx.now())
  const closing = { id: Bun.randomUUIDv7(), projectId, planId: plan.id }
  if (!(await store.insertClosing(tx, closing, actor.userId, at))) return
  const texts = await textsOf(tx, projectId)
  const { old } = await viewerOf(tx, plan, { userId: actor.userId }, true)
  const jobs = old && opts.jobs ? await knownJobs(tx, plan) : []
  const known = old && opts.sheets ? [...jobs, ...(await knownPoints(tx, plan, texts, jobs.length))] : jobs
  const points = CLOSING_TEMPLATE_KINDS.flatMap((kind) => {
    const mine = known.filter((p) => p.kind === kind)
    return mine.length > 0 ? mine : [newPoint({ kind, madeBy: 'template', name: texts.points[kind].name })]
  })
  await store.writePoints(tx, closing, points, actor.userId, at)
  await said(tx, ctx, actor, closing, 'started', points.length)
}

/** Writes the points as another version of each, and of the list. */
async function change(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, o: Open, what: ClosingChange, points: readonly PointRow[], opts: { gone?: readonly string[]; fresh?: readonly PointRow[]; count?: number } = {}): Promise<void> {
  await store.deletePoints(tx, o.closing.id, opts.gone ?? [])
  await store.writePoints(tx, o.closing, [...points.map((p) => ({ ...p, version: p.version + 1 })), ...(opts.fresh ?? [])], actor.userId, o.at)
  o.closing = await store.writeClosing(tx, o.closing, o.at)
  await said(tx, ctx, actor, o.closing, what, opts.count ?? points.length + (opts.fresh?.length ?? 0) + (opts.gone?.length ?? 0))
}

function pointIn(points: readonly PointRow[], id: string, version?: number): PointRow {
  const point = points.find((p) => p.id === id.toLowerCase())
  if (!point) throw new ApiError('not_found', 'The list has no such point.')
  if (version !== undefined && point.version !== version) throw stale(point.version)
  return point
}

/** Somebody with a role on the plan's project. */
async function ownerOf(tx: OrgTx, projectId: string, given: string | null | undefined): Promise<string | null> {
  if (!given) return null
  const userId = given.toLowerCase()
  if (!(await hasRole(tx, projectId, userId))) throw invalid('body.ownerId', 'is not a person with a role on this project')
  return userId
}
async function hasRole(tx: OrgTx, projectId: string, userId: string): Promise<boolean> {
  const project = await findLiveProject(tx, projectId)
  return project !== null && (await effectiveRole(tx, { userId }, project)) !== null
}
/** Whether a work item can be given to them: a viewer who answers for a point cannot do its item. */
async function worksOnItems(tx: OrgTx, projectId: string, userId: string): Promise<boolean> {
  const project = await findLiveProject(tx, projectId)
  return project !== null && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('workItem.write')
}

export async function addPoint(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: AddClosingPointBody): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  if (o.closing.closedAt) throw isClosed()
  if (o.points.length >= CLOSING_LIMITS.points) throw limitReached(ctx, 'closing_points', CLOSING_LIMITS.points)
  const { kind, name, note = null, unknown = null } = body
  const point = newPoint({ kind, name, note, unknown, madeBy: 'person', details: detailsFor(kind, body.details ?? {}), ownerId: await ownerOf(tx, projectId, body.ownerId) })
  await change(tx, ctx, actor, o, 'point_added', [], { fresh: [point] })
}

export async function updatePoint(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, pointId: string, body: UpdateClosingPointBody): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  const point = pointIn(o.points, pointId, body.version)
  if (o.closing.closedAt) throw isClosed()
  const kind = body.kind ?? point.kind
  const next: PointRow = {
    ...point,
    kind,
    name: body.name ?? point.name,
    note: body.note === undefined ? point.note : body.note,
    unknown: body.unknown === undefined ? point.unknown : body.unknown,
    details: detailsFor(kind, { ...point.details, ...body.details }),
    // somebody who has no role on the project any more stays named until the name is changed
    ownerId: body.ownerId === undefined || body.ownerId?.toLowerCase() === point.ownerId ? point.ownerId : await ownerOf(tx, projectId, body.ownerId),
  }
  await change(tx, ctx, actor, o, 'point_changed', [next])
}

export async function deletePoint(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, pointId: string): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  const point = pointIn(o.points, pointId)
  if (o.closing.closedAt) throw isClosed()
  await change(tx, ctx, actor, o, 'point_deleted', [], { gone: [point.id] })
}

// ---- proofs ----

/** The files of a proof that is replaced go with it, as a deleted attachment does. */
async function dropFiles(tx: OrgTx, pointId: string, at: Date): Promise<void> {
  await tx.named('specs.closing.files_delete')`
    update spec_attachments set deleted_at = ${at} where org_id = ${tx.orgId} and target_type = 'closing_point' and target_id = ${pointId} and deleted_at is null`
}

export async function provePoint(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, pointId: string, body: ProveClosingPointBody): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  const point = pointIn(o.points, pointId, body.version)
  if (o.closing.closedAt && (await doneOf(tx, [point])).done(point)) throw isClosed()
  const { proof } = body
  if (point.proofKind === 'file') await dropFiles(tx, point.id, o.at)
  const next: PointRow = { ...point, proofKind: proof?.kind ?? null, proof: proof?.text ?? null, proofBy: proof ? actor.userId : null, proofAt: proof ? o.at : null, secondBy: null, secondAt: null }
  await change(tx, ctx, actor, o, proof ? 'proved' : 'proof_taken_back', [next])
}

/** A second person looked at the proof. */
export async function confirmPoint(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, pointId: string, version: number): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  const point = pointIn(o.points, pointId, version)
  if (point.proofKind === null) throw refused('closing_no_proof', 'The point has no proof yet.')
  if (!(await doneOf(tx, [point])).hasProof(point)) throw refused('closing_no_file', 'The file of the proof is not there yet.')
  if (point.proofBy === actor.userId && !(await isPersonal(tx))) throw refused('closing_same_person', 'You gave this proof: somebody else has to look at it.')
  if (point.secondAt) return
  await change(tx, ctx, actor, o, 'confirmed', [{ ...point, secondBy: actor.userId, secondAt: o.at }])
}

// ---- work items ----

/** What the work item of a point says: what has to be done, and what the point says itself. */
function purposeOf(p: PointRow, texts: ClosingTexts): string {
  const todo = p.kind === 'other' ? null : texts.points[p.kind].todo
  const { keepYears, why, where, readers, otherSide } = p.details
  const labelled = ([label, value]: readonly [string, string | null]) => (value ? `${label}: ${value}` : null)
  const about = [keepYears && texts.keep(keepYears), ...([[texts.why, why], [texts.where, where], [texts.readers, readers], [texts.otherSide, otherSide], [texts.unknown, p.unknown]] as const).map(labelled)]
  const text = [todo, p.note, about.filter(Boolean).join('\n')].filter(Boolean).join('\n\n')
  // a section is measured in bytes, and a character has at most four
  return Buffer.byteLength(text) <= WORK_ITEM_LIMITS.sectionBytes ? text : chars(text, WORK_ITEM_LIMITS.sectionBytes / 4)
}

export async function makeItems(tx: OrgTx, ctx: SpecsContext, items: WorkItemsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: MakeClosingItemsBody): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  const { done } = await doneOf(tx, o.points)
  const wanted = body.points ? body.points.map((id) => pointIn(o.points, id)) : o.points.filter((p) => !done(p))
  const texts = await textsOf(tx, projectId)
  const made: PointRow[] = []
  // one whose item was made meanwhile keeps it
  for (const p of wanted.filter((w) => w.itemId === null)) {
    const assignee = p.ownerId && (await worksOnItems(tx, projectId, p.ownerId)) ? { assigneeId: p.ownerId } : {}
    const title = chars(oneLine(texts.item(o.plan.oldProjectName, p.name)), WORK_ITEM_LIMITS.titleChars)
    const item = await createWorkItem(tx, items, actor, projectId, { title, type: 'chore', description: { purpose: purposeOf(p, texts) || null }, ...assignee } as never)
    made.push({ ...p, itemId: item.id })
  }
  if (made.length > 0) await change(tx, ctx, actor, o, 'items_made', made)
}

// ---- closing ----

/** The project of the old system that can only be read from then on: none when it is the plan's own, archived or gone. */
export async function projectToClose(tx: OrgTx, plan: Pick<PlanRow, 'projectId' | 'oldProjectId'>) {
  return plan.oldProjectId === null || plan.oldProjectId === plan.projectId ? null : findLiveProject(tx, plan.oldProjectId)
}
/** Whether the person may say so for the old project too. */
export async function mayCloseOld(tx: OrgTx, actor: Pick<SpecsChangeActor, 'userId'>, plan: Pick<PlanRow, 'projectId' | 'oldProjectId'>): Promise<boolean> {
  const old = await projectToClose(tx, plan)
  return old === null || (await heldActionsOn(tx, actor, old)).includes('project.manage')
}
async function checkOld(tx: OrgTx, actor: SpecsChangeActor, plan: PlanRow): Promise<void> {
  if (!(await mayCloseOld(tx, actor, plan))) throw new ApiError('forbidden', "Only an owner or admin of the old system's project closes it.")
}

/** The activity and the audit log of both projects say that the system was closed, or opened again. */
async function saidOnBoth(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, closing: ClosingRow, oldProjectId: string | null, verb: 'specs.closing.closed' | 'specs.closing.reopened', open: number): Promise<void> {
  for (const [projectId, side] of [[closing.projectId, 'new'], ...(oldProjectId ? [[oldProjectId, 'old'] as const] : [])] as const)
    await recordSpecsEvent(tx, ctx, {
      projectId,
      verb,
      objectType: 'parity_plan',
      objectId: closing.planId,
      ...eventActor(actor),
      data: { project_id: projectId, side, ...(verb === 'specs.closing.closed' ? { open } : {}) },
      meta: actor.meta,
    })
}

export async function closeSystem(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: CloseSystemBody): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  await checkOld(tx, actor, o.plan)
  if (o.closing.closedAt) throw refused('closing_closed', 'The system is closed already.')
  if (o.closing.version !== body.version) throw stale(o.closing.version)
  if (body.on > dayOf(o.at.getTime() + FIRST_ISLANDS_MS)) throw invalid('body.on', 'must not be in the future')
  const { done } = await doneOf(tx, o.points)
  const left = o.points.filter((p) => !done(p))
  if (left.length > 0 && !body.reason) throw refused('closing_open_points', 'Points of the list are open. Write why the system is closed all the same.', { points: left.map((p) => p.id) })
  const old = await projectToClose(tx, o.plan)
  o.closing = await store.writeClosing(
    tx,
    { ...o.closing, readOnlyProjectId: old?.id ?? null, switchedOffOn: body.on, closedAt: o.at, closedBy: actor.userId, openReason: left.length > 0 ? body.reason! : null, proposal: null },
    o.at,
  )
  // who has a document of the old project open reads it only from then on
  if (old) await notifyRightsChanged(tx, old.id)
  await makeDates(tx, o, body.on, actor.userId)
  await saidOnBoth(tx, ctx, actor, o.closing, old?.id ?? null, 'specs.closing.closed', left.length)
}

/** Reading a sample every year, and deleting it at its end, for each kind of data that is kept and has no such date. */
async function makeDates(tx: OrgTx, o: Open, on: string, by: string): Promise<void> {
  const texts = await textsOf(tx, o.closing.projectId)
  const have = await store.readDates(tx, o.closing.id)
  const dates = o.points.filter((p) => p.kind === 'data_keep').flatMap((p): DateRow[] => {
    const one = (kind: 'read_sample' | 'delete', name: string, years: number, everyYears: number | null): DateRow[] =>
      have.some((d) => d.pointId === p.id && d.kind === kind)
        ? []
        : [{ id: Bun.randomUUIDv7(), version: 1, pointId: p.id, kind, madeBy: 'closing', name: chars(name, CLOSING_LIMITS.nameChars), dueOn: yearsLater(on, years), everyYears, role: 'admin', toldOn: null, doneOn: null }]
    return [...one('read_sample', texts.readSample(p.name), 1, 1), ...(p.details.keepYears ? one('delete', texts.delete(p.name), p.details.keepYears, null) : [])]
  })
  await store.writeDates(tx, o.closing, dates.slice(0, CLOSING_LIMITS.dates - have.length), by, o.at)
}

/** Opens the list again, and the old system's project with it. The dates closing made go, as far as nobody ticked them. */
export async function reopenSystem(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, version: number): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  await checkOld(tx, actor, o.plan)
  if (!o.closing.closedAt) throw refused('closing_not_closed', 'The system is not closed.')
  if (o.closing.version !== version) throw stale(o.closing.version)
  const made = (await store.readDates(tx, o.closing.id)).filter((d) => d.madeBy === 'closing').map((d) => d.id)
  const ticked = new Set((await store.readChecks(tx, made, 1)).map((c) => c.dateId))
  await store.deleteDates(tx, o.closing.id, made.filter((id) => !ticked.has(id)))
  const old = o.closing.readOnlyProjectId
  o.closing = await store.writeClosing(tx, { ...o.closing, readOnlyProjectId: null, switchedOffOn: null, closedAt: null, closedBy: null, openReason: null }, o.at)
  if (old) await notifyRightsChanged(tx, old)
  await saidOnBoth(tx, ctx, actor, o.closing, old, 'specs.closing.reopened', 0)
}

// ---- later dates ----

interface OpenDate {
  closing: ClosingRow
  dates: DateRow[]
  at: Date
}
async function openDates(tx: OrgTx, ctx: Pick<SpecsContext, 'now'>, projectId: string, planId: string): Promise<OpenDate> {
  const { closing, at } = await open(tx, ctx, projectId, planId)
  return { closing, dates: await store.readDates(tx, closing.id), at }
}
function dateIn(dates: readonly DateRow[], id: string, version?: number): DateRow {
  const date = dates.find((d) => d.id === id.toLowerCase())
  if (!date) throw new ApiError('not_found', 'The list has no such date.')
  if (version !== undefined && date.version !== version) throw stale(date.version)
  return date
}
const dateDone = () => refused('closing_date_done', 'It was done: what is written about it stays.')

/** Whether the person keeps the dates of the list: who may edit the plan's project, also when it can only be read by now. */
export async function mayKeepDates(tx: OrgTx, actor: Pick<SpecsChangeActor, 'userId'>, projectId: string): Promise<boolean> {
  const project = await findLiveProject(tx, projectId)
  return project !== null && (await heldActionsOn(tx, actor, project)).includes('document.edit')
}
const checkKeeps = async (tx: OrgTx, actor: SpecsChangeActor, projectId: string) => {
  if (!(await mayKeepDates(tx, actor, projectId))) throw new ApiError('forbidden')
}

async function pointFor(tx: OrgTx, closingId: string, id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  const wanted = id.toLowerCase()
  if (!(await store.readPoints(tx, closingId)).some((p) => p.id === wanted)) throw invalid('body.pointId', 'is not a point of this list')
  return wanted
}

export async function addDate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: AddClosingDateBody): Promise<void> {
  const { closing, dates, at } = await openDates(tx, ctx, projectId, planId)
  if (dates.length >= CLOSING_LIMITS.dates) throw limitReached(ctx, 'closing_dates', CLOSING_LIMITS.dates)
  const { kind, name, dueOn, role, everyYears = null } = body
  const date: DateRow = { id: Bun.randomUUIDv7(), version: 1, pointId: await pointFor(tx, closing.id, body.pointId), kind, madeBy: 'person', name, dueOn, everyYears, role, toldOn: null, doneOn: null }
  await store.writeDates(tx, closing, [date], actor.userId, at)
  await said(tx, ctx, actor, closing, 'date_added')
}

export async function updateDate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, dateId: string, body: UpdateClosingDateBody): Promise<void> {
  await checkKeeps(tx, actor, projectId)
  const { closing, dates, at } = await openDates(tx, ctx, projectId, planId)
  const date = dateIn(dates, dateId, body.version)
  if (date.doneOn) throw dateDone()
  const { version: _v, pointId, ...given } = body
  const next = { ...date, ...given, version: date.version + 1, pointId: pointId === undefined ? date.pointId : await pointFor(tx, closing.id, pointId) }
  // another day, or other people: they are told anew
  if (next.dueOn !== date.dueOn || next.role !== date.role) next.toldOn = null
  await store.writeDates(tx, closing, [next], actor.userId, at)
  await said(tx, ctx, actor, closing, 'date_changed')
}

export async function deleteDate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, dateId: string): Promise<void> {
  await checkKeeps(tx, actor, projectId)
  const { closing, dates } = await openDates(tx, ctx, projectId, planId)
  const date = dateIn(dates, dateId)
  if ((await store.readChecks(tx, [date.id], 1)).length > 0) throw dateDone()
  await store.deleteDates(tx, closing.id, [date.id])
  await said(tx, ctx, actor, closing, 'date_deleted')
}

/** It was done, or tried and did not work. What comes back every so many years is due again then; what did not work stays due. */
export async function doneDate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, dateId: string, body: DoneClosingDateBody): Promise<void> {
  await checkKeeps(tx, actor, projectId)
  const { closing, dates, at } = await openDates(tx, ctx, projectId, planId)
  const date = dateIn(dates, dateId, body.version)
  if (date.doneOn) throw dateDone()
  const today = dayOf(at)
  await store.insertCheck(tx, closing, { id: Bun.randomUUIDv7(), dateId: date.id, dueOn: date.dueOn, worked: body.worked, note: body.note, doneBy: actor.userId, doneAt: at, secondBy: null, secondAt: null })
  const next: DateRow = { ...date, version: date.version + 1 }
  if (!body.worked) next.toldOn = today
  else if (date.everyYears === null) next.doneOn = today
  else Object.assign(next, { dueOn: nextDue(date.dueOn, date.everyYears, today), toldOn: null })
  await store.writeDates(tx, closing, [next], actor.userId, at)
  await said(tx, ctx, actor, closing, body.worked ? 'date_done' : 'date_failed')
}

/** The last time data was deleted for a date, while nobody else has looked at the proof. */
export const unseenCheck = (date: DateRow, checks: readonly CheckRow[]): CheckRow | null => {
  const last = checks.find((c) => c.dateId === date.id)
  return date.kind === 'delete' && last?.worked && last.secondAt === null ? last : null
}

export async function confirmDate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, dateId: string, version: number): Promise<void> {
  await checkKeeps(tx, actor, projectId)
  const { closing, dates, at } = await openDates(tx, ctx, projectId, planId)
  const date = dateIn(dates, dateId, version)
  const check = unseenCheck(date, await store.readChecks(tx, [date.id], 1))
  if (!check) throw refused('closing_no_proof', 'Nothing here waits for a second person.')
  if (check.doneBy === actor.userId && !(await isPersonal(tx))) throw refused('closing_same_person', 'You did this: somebody else has to look at it.')
  await store.confirmCheck(tx, check.id, actor.userId, at)
  await store.writeDates(tx, closing, [{ ...date, version: date.version + 1 }], actor.userId, at)
  await said(tx, ctx, actor, closing, 'date_confirmed')
}

/** The days a date that nobody ticked is reminded of: its day, and every 30 days after. */
export const remindedUntil = (today: string): string => dayOf(Date.parse(today) - CLOSING_LIMITS.remindEveryDays * DAY_MS)

// ---- what the agent proposes ----

/** Keeps `points` as the list's proposal, in place of one that nobody answered. Their passages and points were checked. */
export async function propose(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, points: ClosingProposedPoint[]): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  if (o.closing.closedAt) throw isClosed()
  o.closing = await store.writeClosing(tx, { ...o.closing, proposal: { id: Bun.randomUUIDv7(), at: o.at.toISOString(), points } }, o.at)
  await said(tx, ctx, actor, o.closing, 'proposed', points.length)
}

export async function acceptProposal(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: AcceptClosingProposalBody): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  if (o.closing.closedAt) throw isClosed()
  const { proposal } = o.closing
  if (!proposal || proposal.id !== body.proposalId.toLowerCase()) throw refused('closing_proposal_gone', 'The proposal was answered, or there is a newer one.')
  if (body.points?.some((n) => n > proposal.points.length)) throw invalid('body.points', 'names a point that is not in the proposal')
  const taken = proposal.points.filter((_, n) => !body.points || body.points.includes(n + 1))
  const { changed, fresh, gone } = takeOver(o.points, taken)
  if (o.points.length - gone.length + fresh.length > CLOSING_LIMITS.points) throw limitReached(ctx, 'closing_points', CLOSING_LIMITS.points)
  o.closing = { ...o.closing, proposal: null }
  await change(tx, ctx, actor, o, 'proposal_accepted', changed, { gone, fresh, count: taken.length })
}

export async function dropProposal(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, proposalId: string): Promise<void> {
  const o = await open(tx, ctx, projectId, planId)
  const { proposal } = o.closing
  if (proposal?.id !== proposalId.toLowerCase()) return
  o.closing = await store.writeClosing(tx, { ...o.closing, proposal: null }, o.at)
  await said(tx, ctx, actor, o.closing, 'proposal_refused', proposal.points.length)
}
