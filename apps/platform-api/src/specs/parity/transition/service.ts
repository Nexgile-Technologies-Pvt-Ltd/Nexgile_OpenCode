/**
 * RPL-3: the transition steps of a parity plan (docs/specs/transition.md): adding, changing, moving and deleting steps
 * and kinds of record, what a step says about features and records, and the spec made from its rules for copying.
 *
 * - Every change holds the plan's row, so two people change one after the other. A step or record that changed since it
 *   was opened is refused (409 `version_conflict`); what a step says about one feature or record is set as it is asked
 *   for, so two people who fill different cells of one step do not stand in each other's way.
 * - A planned date that moves while later steps have one asks what they do (409 `transition_later_steps`): nothing moves
 *   before a person said so. Steps that are over (`done_on`) never move.
 * - Everyone who edits the project's documents may do it. Names of the old features are shown as in the parity plan,
 *   and no word of their rules is here.
 * - A step can name places of the project (RPL-7). What a person said about them once it was over no longer holds when its
 *   places or the day it was over change.
 * - Audit entries and activity hold ids, codes and counts, never a name, a condition or a rule.
 */
import type { OrgTx } from '@nexgile/db'
import {
  TRANSITION_LIMITS,
  type AddTransitionRecordBody,
  type AddTransitionStepBody,
  type SetTransitionBody,
  type Transition,
  type TransitionChange,
  type UpdateTransitionRecordBody,
  type UpdateTransitionStepBody,
} from '@nexgile/platform-client'
import { daysBetween, moveDate, recordThrough, type TransitionRecordRule, type TransitionStepLike } from '@nexgile/spec-model/transition'
import { ApiError } from '../../../http/errors.ts'
import { readPlaces, readWord } from '../../places/store.ts'
import { createSpec, limitReached, type SpecsChangeActor, type SpecsContext } from '../../store.ts'
import { openPlan, recordParity } from '../service.ts'
import type { PlanRow } from '../sync.ts'
import { copyRulesMarkdown, isCopied } from './copy-rules.ts'
import { deleteRecordRow, deleteStepRow, insertRecord, insertStep, knownFeatures, readFeatures, readRecords, readSteps, writeRecord, writeStepPlaces, writeSteps, type RecordRow, type StepRow } from './store.ts'

export const TRANSITION_FLAG = 'specs.transition'

const refused = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const stale = (version: number) => new ApiError('version_conflict', undefined, { details: { version } })

/** A step as the shared rules read it. */
export const asStep = (s: StepRow): TransitionStepLike => ({ id: s.id, plannedOn: s.plannedOn, doneOn: s.doneOn, wayBack: s.wayBack, features: new Map(Object.entries(s.features)), records: new Map(Object.entries(s.records)) })

/** The whole table, as every route answers it. */
export async function transitionOf(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId'>, { places: seen, ...may }: Pick<Transition, 'enabled' | 'mayEdit' | 'mayMakeSpec'> & { places: Pick<Transition['places'], 'enabled' | 'named'> }): Promise<Transition> {
  const planId = plan.id
  const [steps, records] = [await readSteps(tx, planId), await readRecords(tx, planId)]
  const named = [...new Set([...steps.flatMap((s) => Object.keys(s.features)), ...records.flatMap((r) => r.features)])]
  const { list, total } = await readFeatures(tx, planId, named)
  const listed = new Set(list.map((f) => f.itemId))
  const places = await readPlaces(tx, plan.projectId)
  const there = new Set(places.map((p) => p.id))
  return {
    planId,
    ...may,
    steps: steps.map((s) => ({
      id: s.id,
      version: s.version,
      name: s.name,
      plannedOn: s.plannedOn,
      doneOn: s.doneOn,
      entry: s.entry,
      exit: s.exit,
      wayBack: s.wayBack,
      features: Object.entries(s.features).flatMap(([itemId, rule]) => (listed.has(itemId) ? [{ itemId, ...rule }] : [])),
      records: Object.entries(s.records).map(([recordId, rule]) => ({ recordId, ...rule })),
      places: s.places.filter((id) => there.has(id)),
      placesAnswer: s.placesAnswer,
      spec: s.spec,
    })),
    records: records.map((r) => ({ id: r.id, version: r.version, name: r.name, features: r.features.filter((id) => listed.has(id)) })),
    features: list,
    featuresLeftOut: total - list.length,
    places: { ...seen, word: await readWord(tx, plan.projectId), list: places.map((p) => ({ id: p.id, name: seen.named ? p.name : null, group: seen.named ? p.group : null })) },
  }
}

interface Open {
  plan: PlanRow
  at: Date
  steps: StepRow[]
}

async function open(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string): Promise<Open> {
  const { plan, at } = await openPlan(tx, ctx, actor, projectId, planId)
  return { plan, at, steps: await readSteps(tx, plan.id) }
}

function stepIn(steps: readonly StepRow[], id: string): StepRow {
  const step = steps.find((s) => s.id === id.toLowerCase())
  if (!step) throw new ApiError('not_found', 'The plan has no such step.')
  return step
}

/** The steps with `step` after the one named (null: first), numbered again. Answers those whose place changed. */
function place(steps: readonly StepRow[], step: StepRow, after: string | null | undefined): { order: StepRow[]; moved: StepRow[] } {
  const rest = steps.filter((s) => s.id !== step.id)
  const at = after === undefined ? rest.length : after === null ? 0 : rest.findIndex((s) => s.id === after.toLowerCase()) + 1
  if (after && at === 0) throw invalid('body.after', 'is not another step of this plan')
  const order = [...rest.slice(0, at), step, ...rest.slice(at)]
  const moved = order.filter((s, n) => s.position !== n)
  order.forEach((s, n) => {
    s.position = n
  })
  return { order, moved }
}

const said = async (tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, plan: PlanRow, change: TransitionChange, counts: { steps?: number; features?: number; records?: number } = {}) =>
  recordParity(tx, ctx, actor, plan, 'specs.transition.changed', { project_id: plan.projectId, change, ...counts })

/** The places of the project with these ids; 400 for one it does not have. */
async function placesIn(tx: OrgTx, plan: PlanRow, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return []
  const there = new Set((await readPlaces(tx, plan.projectId)).map((p) => p.id))
  const wanted = ids.map((id) => id.toLowerCase())
  if (wanted.some((id) => !there.has(id))) throw invalid('body.places', 'names a place that the project does not have')
  return wanted
}

export async function addStep(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: AddTransitionStepBody): Promise<void> {
  const { plan, at, steps } = await open(tx, ctx, actor, projectId, planId)
  if (steps.length >= TRANSITION_LIMITS.steps) throw limitReached(ctx, 'transition_steps', TRANSITION_LIMITS.steps)
  const step: StepRow = {
    id: Bun.randomUUIDv7(),
    position: -1,
    version: 1,
    name: body.name,
    plannedOn: body.plannedOn ?? null,
    doneOn: null,
    entry: body.entry ?? null,
    exit: body.exit ?? null,
    wayBack: body.wayBack ?? null,
    features: {},
    records: {},
    spec: null,
    places: await placesIn(tx, plan, body.places ?? []),
    placesAnswer: null,
  }
  const { moved } = place(steps, step, body.after)
  await insertStep(tx, plan, step, actor.userId, at)
  await writeSteps(tx, moved.filter((s) => s.id !== step.id), at)
  await said(tx, ctx, actor, plan, 'step_added')
}

export async function updateStep(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, stepId: string, body: UpdateTransitionStepBody): Promise<void> {
  const { plan, at, steps } = await open(tx, ctx, actor, projectId, planId)
  const step = stepIn(steps, stepId)
  if (step.version !== body.version) throw stale(step.version)
  // a day later than today in every time zone has not come yet
  if (body.doneOn && body.doneOn > moveDate(at.toISOString().slice(0, 10), 1)) throw invalid('body.doneOn', 'has not come yet')
  const { order, moved } = body.after === undefined ? { order: steps, moved: [] } : place(steps, step, body.after)
  const changed = new Set([step, ...moved])
  if (body.plannedOn && step.plannedOn && body.plannedOn !== step.plannedOn) {
    const days = daysBetween(step.plannedOn, body.plannedOn)
    const later = order.slice(order.indexOf(step) + 1).filter((s) => s.plannedOn !== null && s.doneOn === null)
    if (later.length > 0 && body.later === undefined) throw refused('transition_later_steps', 'Later steps have dates too. Say whether they move as well.', { steps: later.length, days })
    if (body.later === 'move') {
      for (const s of later) {
        s.plannedOn = moveDate(s.plannedOn!, days)
        if (s.plannedOn < '2000-01-01' || s.plannedOn >= '2100-01-01') throw invalid('body.plannedOn', 'moves a later step out of the calendar')
        changed.add(s)
      }
    }
  }
  if (body.places !== undefined || (body.doneOn !== undefined && body.doneOn !== step.doneOn)) await writeStepPlaces(tx, step.id, body.places ? await placesIn(tx, plan, body.places) : step.places, at)
  if (body.name !== undefined) step.name = body.name
  for (const field of ['plannedOn', 'doneOn', 'entry', 'exit', 'wayBack'] as const) if (body[field] !== undefined) step[field] = body[field]
  await writeSteps(tx, [...changed], at)
  await said(tx, ctx, actor, plan, 'step_changed', { steps: changed.size })
}

export async function deleteStep(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, stepId: string): Promise<void> {
  const { plan, steps } = await open(tx, ctx, actor, projectId, planId)
  await deleteStepRow(tx, stepIn(steps, stepId).id)
  await said(tx, ctx, actor, plan, 'step_deleted')
}

/** The features of the plan with these ids; 400 for one that is not a feature of its old side. */
async function features(tx: OrgTx, plan: PlanRow, ids: readonly string[], path: string): Promise<string[]> {
  const wanted = ids.map((id) => id.toLowerCase())
  const known = await knownFeatures(tx, plan.id, wanted)
  if (known.size !== wanted.length) throw invalid(path, 'names a feature that is not in the plan')
  return wanted
}

const sameUse = (a: { use: string; groups: string | null } | undefined, b: { use: string; groups: string | null } | undefined) => a?.use === b?.use && (a?.groups ?? null) === (b?.groups ?? null)
const sameRule = (a: TransitionRecordRule | null, b: TransitionRecordRule | null) => (a && b ? a.owner === b.owner && a.share === b.share && a.delay === b.delay && a.conflict === b.conflict : a === b)

export async function setCells(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, stepId: string, body: SetTransitionBody): Promise<void> {
  const { plan, at, steps } = await open(tx, ctx, actor, projectId, planId)
  const step = stepIn(steps, stepId)
  if (body.features) {
    const { use, groups } = body.features
    const was = body.features.was && new Map(body.features.was.map((f) => [f.itemId.toLowerCase(), f]))
    for (const id of await features(tx, plan, body.features.items, 'body.features.items')) {
      if (was && !sameUse(was.get(id), step.features[id]) && !sameUse(use === null ? undefined : { use, groups: groups ?? null }, step.features[id])) throw stale(step.version)
      if (use === null) delete step.features[id]
      else step.features[id] = { use, groups: groups ?? null }
    }
    if (Object.keys(step.features).length > TRANSITION_LIMITS.featuresPerStep) throw limitReached(ctx, 'transition_features_per_step', TRANSITION_LIMITS.featuresPerStep)
  }
  if (body.records) {
    const known = new Set((await readRecords(tx, plan.id)).map((r) => r.id))
    const { rule, was } = body.records
    for (const id of body.records.ids.map((i) => i.toLowerCase())) {
      if (!known.has(id)) throw invalid('body.records.ids', 'names a kind of record that is not in the plan')
      if (was !== undefined && !sameRule(was, step.records[id] ?? null)) throw stale(step.version)
      if (rule === null) delete step.records[id]
      else step.records[id] = { owner: rule.owner, share: rule.share, delay: rule.delay ?? null, conflict: rule.conflict ?? null }
    }
  }
  await writeSteps(tx, [step], at)
  await said(tx, ctx, actor, plan, 'set', { features: body.features?.items.length ?? 0, records: body.records?.ids.length ?? 0 })
}

const nameTaken = () => refused('transition_record_exists', 'The plan has a kind of record with this name.')
const sameName = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

export async function addRecord(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: AddTransitionRecordBody): Promise<void> {
  const { plan, at } = await open(tx, ctx, actor, projectId, planId)
  const records = await readRecords(tx, plan.id)
  if (records.length >= TRANSITION_LIMITS.records) throw limitReached(ctx, 'transition_records', TRANSITION_LIMITS.records)
  if (records.some((r) => sameName(r.name, body.name))) throw nameTaken()
  const changedBy = await features(tx, plan, body.features ?? [], 'body.features')
  await insertRecord(tx, plan, { id: Bun.randomUUIDv7(), position: (records.at(-1)?.position ?? -1) + 1, name: body.name, features: changedBy }, actor.userId, at)
  await said(tx, ctx, actor, plan, 'record_added', { features: changedBy.length })
}

async function recordIn(tx: OrgTx, plan: PlanRow, id: string): Promise<{ record: RecordRow; others: RecordRow[] }> {
  const records = await readRecords(tx, plan.id)
  const record = records.find((r) => r.id === id.toLowerCase())
  if (!record) throw new ApiError('not_found', 'The plan has no such kind of record.')
  return { record, others: records.filter((r) => r !== record) }
}

export async function updateRecord(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, recordId: string, body: UpdateTransitionRecordBody): Promise<void> {
  const { plan, at } = await open(tx, ctx, actor, projectId, planId)
  const { record, others } = await recordIn(tx, plan, recordId)
  if (record.version !== body.version) throw stale(record.version)
  if (body.name !== undefined && others.some((r) => sameName(r.name, body.name!))) throw nameTaken()
  await writeRecord(tx, { ...record, name: body.name ?? record.name, features: body.features ? await features(tx, plan, body.features, 'body.features') : record.features }, at)
  await said(tx, ctx, actor, plan, 'record_changed', { features: body.features?.length ?? 0 })
}

export async function deleteRecord(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, recordId: string): Promise<void> {
  const { plan, at } = await open(tx, ctx, actor, projectId, planId)
  const { record } = await recordIn(tx, plan, recordId)
  await deleteRecordRow(tx, plan.id, record.id, at)
  await said(tx, ctx, actor, plan, 'record_deleted')
}

/** The names a spec of the step may get, the first free one of them. */
const specNames = (step: StepRow, number: number): string[] => {
  const name = `Copy rules: ${step.name}`.slice(0, 180)
  return [name, `${name} (step ${number})`, ...Array.from({ length: 8 }, (_, n) => `${name} (${n + 2})`)]
}

/**
 * The spec whose requirements say what is copied while the step holds: also what an earlier step said and this one did
 * not change. A step whose spec is still there answers with that one; 409 `transition_no_copies` when nothing is copied.
 */
export async function makeSpec(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, stepId: string): Promise<void> {
  const { plan, at, steps } = await open(tx, ctx, actor, projectId, planId)
  const step = stepIn(steps, stepId)
  if (step.spec) return
  const n = steps.indexOf(step)
  const until = steps.map(asStep)
  const copied = (await readRecords(tx, plan.id)).flatMap((r) => {
    const rule = recordThrough(until, r.id)[n]!
    return isCopied(rule) ? [{ name: r.name, rule }] : []
  })
  if (copied.length === 0) throw refused('transition_no_copies', 'No kind of record is copied in this step.')
  let lastError: unknown = null
  for (const name of specNames(step, n + 1)) {
    try {
      const { spec } = await createSpec(tx, ctx, actor, projectId, { name, type: 'feature', markdown: { requirements: copyRulesMarkdown(name, { name: step.name, plannedOn: step.plannedOn, number: n + 1 }, plan.name, copied) } })
      step.spec = { id: spec.id, slug: spec.slug, name: spec.title }
      await writeSteps(tx, [step], at)
      await said(tx, ctx, actor, plan, 'spec_made', { records: copied.length })
      return
    } catch (err) {
      const taken = err instanceof ApiError && err.code === 'conflict' && (err.details as { reason?: string } | undefined)?.reason === 'slug_taken'
      if (!taken) throw err
      lastError = err
    }
  }
  throw lastError
}
