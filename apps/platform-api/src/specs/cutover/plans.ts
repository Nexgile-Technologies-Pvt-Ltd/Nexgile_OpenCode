/**
 * RPL-5: the changes of a switch-over plan (docs/specs/switch-over.md): the plan, its steps, and the answer to what the
 * agent proposes.
 *
 * - Every change holds the plan's row, so two people change one after the other. The plan's fields and each step have a
 *   version: who changes one that somebody else changed since is refused (409 `version_conflict`).
 * - A step waits for steps of the same plan and never in a circle (409 `cutover_circle`). When one goes, what waited for
 *   it waits for what it waited for, so that the order of the rest stays as it was.
 * - An owner or deputy is a person with a role on the project, or a name the team typed.
 * - A plan that was run for real cannot be deleted (409 `cutover_has_record`), and no run changes a plan.
 * - Audit entries and activity hold ids, codes and counts, never a name or a word of the plan.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CUTOVER_LIMITS,
  type AcceptCutoverProposalBody,
  type AddCutoverStepBody,
  type CreateCutoverPlanBody,
  type CutoverChange,
  type CutoverPerson,
  type CutoverPlan,
  type CutoverPlanSummary,
  type CutoverProposedStep,
  type CutoverRefusal,
  type CutoverRunSummary,
  type CutoverStep,
  type UpdateCutoverPlanBody,
  type UpdateCutoverStepBody,
} from '@nexgile/platform-client'
import { circleOf } from '@nexgile/spec-model/cutover'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { effectiveRole, findLiveProject } from '../authz.ts'
import { peopleOf } from '../parity/reads.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { countSteps, deletePlanRow, insertPlan, readParityPlans, readPlan, readPlans, readRuns, readSteps, writePlan, writeProposal, writeSteps, type PlanRow, type RunHead, type StepRow, type Who } from './store.ts'

export const CUTOVER_FLAG = 'specs.cutover'

export const refused = (reason: CutoverRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
export const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const stale = (version: number) => new ApiError('version_conflict', undefined, { details: { version } })

type Names = Awaited<ReturnType<typeof peopleOf>>
const NOBODY: CutoverPerson = { userId: null, name: null }
/** A person as an answer names them; one whose account is deleted has neither id nor name. */
export const personJson = (names: Names, id: string | null): CutoverPerson => {
  const person = names(id)
  return person ? { userId: person.id, name: person.name } : NOBODY
}
const whoJson = (names: Names, w: Who): CutoverPerson | null => (w === null ? null : 'name' in w ? { userId: null, name: w.name } : personJson(names, w.userId))
export const accountsOf = (steps: readonly StepRow[]): string[] => steps.flatMap((s) => [s.owner, s.deputy]).flatMap((w) => (w && 'userId' in w ? [w.userId] : []))
export const stepJson = (s: StepRow, names: Names): CutoverStep => ({ ...s, owner: whoJson(names, s.owner), deputy: whoJson(names, s.deputy) })

export const runSummary = (r: RunHead): CutoverRunSummary => ({ id: r.id, kind: r.kind, startedAt: r.startedAt.toISOString(), endedAt: r.endedAt?.toISOString() ?? null, outcome: r.outcome, behind: r.lateMinutes })

export async function planList(tx: OrgTx, projectId: string): Promise<{ items: CutoverPlanSummary[]; parityPlans: { id: string; name: string }[] }> {
  const plans = await readPlans(tx, projectId)
  const [counts, going, parityPlans] = [await countSteps(tx, projectId), await readRuns(tx, plans.map((p) => p.id), { going: true }), await readParityPlans(tx, projectId)]
  const items = plans.map((p) => {
    const run = going.find((r) => r.planId === p.id)
    return { id: p.id, name: p.name, timeZone: p.timeZone, startsAt: p.startsAt, endsAt: p.endsAt, steps: counts.get(p.id) ?? 0, running: run ? runSummary(run) : null }
  })
  return { items, parityPlans }
}

export async function planJson(tx: OrgTx, plan: PlanRow, may: Pick<CutoverPlan, 'enabled' | 'mayEdit'>): Promise<CutoverPlan> {
  const steps = await readSteps(tx, plan.id)
  const names = await peopleOf(tx, accountsOf(steps))
  const { projectId, parityPlanId, ...fields } = plan
  return {
    ...fields,
    parityPlan: parityPlanId ? ((await readParityPlans(tx, projectId)).find((p) => p.id === parityPlanId) ?? null) : null,
    ...may,
    steps: steps.map((s) => stepJson(s, names)),
    runs: (await readRuns(tx, [plan.id])).map(runSummary),
  }
}

interface Open {
  plan: PlanRow
  steps: StepRow[]
  at: Date
}
/** The plan, locked for a change, with its steps. */
export async function openPlan(tx: OrgTx, ctx: Pick<SpecsContext, 'now'>, projectId: string, planId: string): Promise<Open> {
  const plan = await readPlan(tx, projectId, planId, { lock: true })
  if (!plan) throw new ApiError('not_found')
  return { plan, steps: await readSteps(tx, plan.id), at: new Date(ctx.now()) }
}

const said = async (tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, plan: Pick<PlanRow, 'id' | 'projectId'>, change: CutoverChange, steps?: number) =>
  recordSpecsEvent(tx, ctx, {
    projectId: plan.projectId,
    verb: 'specs.cutover.changed',
    objectType: 'cutover_plan',
    objectId: plan.id,
    ...eventActor(actor),
    data: { project_id: plan.projectId, change, ...(steps === undefined ? {} : { steps }) },
    meta: actor.meta,
  })

/** The parity plan of this project with this id. */
async function parityPlan(tx: OrgTx, projectId: string, id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  const wanted = id.toLowerCase()
  if (!(await readParityPlans(tx, projectId)).some((p) => p.id === wanted)) throw invalid('body.parityPlanId', 'is not a parity plan of this project')
  return wanted
}

export async function createPlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: CreateCutoverPlanBody): Promise<PlanRow> {
  // one plan after another, so that two requests at once keep the limit
  await tx.named('specs.cutover.lock_project')`select id from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for no key update`
  if ((await readPlans(tx, projectId)).length >= CUTOVER_LIMITS.plans) throw limitReached(ctx, 'cutover_plans', CUTOVER_LIMITS.plans)
  const plan: PlanRow = {
    id: Bun.randomUUIDv7(),
    projectId,
    version: 1,
    name: body.name,
    timeZone: body.timeZone,
    startsAt: body.startsAt,
    endsAt: body.endsAt,
    contacts: body.contacts ?? null,
    parityPlanId: await parityPlan(tx, projectId, body.parityPlanId),
    proposal: null,
  }
  await insertPlan(tx, plan, actor.userId, new Date(ctx.now()))
  await said(tx, ctx, actor, plan, 'created')
  return plan
}

const wall = (local: string) => Date.parse(`${local}:00Z`)
/** The time so many minutes later as the clock on the wall counts them. */
const later = (local: string, ms: number) => new Date(wall(local) + ms).toISOString().slice(0, 16)

export async function updatePlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: UpdateCutoverPlanBody): Promise<PlanRow> {
  const { plan, steps, at } = await openPlan(tx, ctx, projectId, planId)
  if (plan.version !== body.version) throw stale(plan.version)
  const next: PlanRow = { ...plan, version: plan.version + 1 }
  for (const field of ['name', 'timeZone', 'startsAt', 'endsAt'] as const) if (body[field] !== undefined) next[field] = body[field]
  if (body.contacts !== undefined) next.contacts = body.contacts
  if (body.parityPlanId !== undefined) next.parityPlanId = await parityPlan(tx, projectId, body.parityPlanId)
  const moved = wall(next.startsAt) - wall(plan.startsAt)
  if (body.moveSteps && moved !== 0) {
    const all = steps.map((s) => (s.startsAt === null ? s : { ...s, startsAt: later(s.startsAt, moved) }))
    if (all.some((s) => s.startsAt !== null && !/^20\d\d-/.test(s.startsAt))) throw invalid('body.startsAt', 'moves a step out of the calendar')
    await writeSteps(tx, plan, steps, all, actor.userId, at)
  }
  await writePlan(tx, next, at)
  await said(tx, ctx, actor, plan, 'updated')
  return next
}

export async function deletePlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string): Promise<void> {
  const { plan } = await openPlan(tx, ctx, projectId, planId)
  const runs = await readRuns(tx, [plan.id])
  const going = runs.find((r) => r.endedAt === null)
  if (going) throw refused('cutover_running', 'A run of the plan is going on.', { runId: going.id })
  if (runs.some((r) => r.kind === 'real')) throw refused('cutover_has_record', 'The plan was run for real. Its record stays, and the plan with it.')
  await deletePlanRow(tx, plan.id)
  await said(tx, ctx, actor, plan, 'deleted')
}

// ---- steps ----

/** The person of a request: somebody with a role on the project, or a typed name. */
async function whoOf(tx: OrgTx, projectId: string, given: Who, path: string): Promise<Who> {
  if (given === null || 'name' in given) return given
  const userId = given.userId.toLowerCase()
  const project = await findLiveProject(tx, projectId)
  if (!project || (await effectiveRole(tx, { userId }, project)) === null) throw invalid(path, 'is not a person with a role on this project')
  return { userId }
}

/** `waitsFor` of the step `id` as ids of other steps of the plan. */
function waits(steps: readonly StepRow[], id: string, given: readonly string[]): string[] {
  const ids = given.map((i) => i.toLowerCase())
  if (ids.some((i) => i === id || !steps.some((s) => s.id === i))) throw invalid('body.waitsFor', 'names a step that is not another step of this plan')
  return ids
}

/** The list with `step` after the one named (null: first; undefined: where it is, a new one last). */
function placed(steps: readonly StepRow[], step: StepRow, after: string | null | undefined): StepRow[] {
  if (after === undefined) return steps.some((s) => s.id === step.id) ? steps.map((s) => (s.id === step.id ? step : s)) : [...steps, step]
  const rest = steps.filter((s) => s.id !== step.id)
  const at = after === null ? 0 : rest.findIndex((s) => s.id === after.toLowerCase()) + 1
  if (after !== null && at === 0) throw invalid('body.after', 'is not another step of this plan')
  return [...rest.slice(0, at), step, ...rest.slice(at)]
}

const noCircle = (steps: readonly StepRow[]) => {
  const circle = circleOf(steps)
  if (circle) throw refused('cutover_circle', 'These steps would wait for each other.', { steps: circle })
}

export async function addStep(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: AddCutoverStepBody): Promise<PlanRow> {
  const { plan, steps, at } = await openPlan(tx, ctx, projectId, planId)
  if (steps.length >= CUTOVER_LIMITS.steps) throw limitReached(ctx, 'cutover_steps', CUTOVER_LIMITS.steps)
  const id = Bun.randomUUIDv7()
  const step: StepRow = {
    id,
    version: 1,
    kind: body.kind,
    name: body.name,
    owner: await whoOf(tx, projectId, body.owner ?? null, 'body.owner'),
    deputy: await whoOf(tx, projectId, body.deputy ?? null, 'body.deputy'),
    startsAt: body.startsAt ?? null,
    minutes: body.minutes,
    waitsFor: waits(steps, id, body.waitsFor ?? []),
    check: body.check ?? null,
    undo: body.undo ?? null,
    conditions: body.conditions ?? [],
  }
  await writeSteps(tx, plan, steps, placed(steps, step, body.after), actor.userId, at)
  await said(tx, ctx, actor, plan, 'step_added', 1)
  return plan
}

function stepIn(steps: readonly StepRow[], id: string): StepRow {
  const step = steps.find((s) => s.id === id.toLowerCase())
  if (!step) throw new ApiError('not_found', 'The plan has no such step.')
  return step
}

export async function updateStep(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, stepId: string, body: UpdateCutoverStepBody): Promise<PlanRow> {
  const { plan, steps, at } = await openPlan(tx, ctx, projectId, planId)
  const step = stepIn(steps, stepId)
  if (step.version !== body.version) throw stale(step.version)
  const { version: _v, after, owner, deputy, waitsFor, ...fields } = body
  const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<StepRow>
  const next: StepRow = {
    ...step,
    ...given,
    // somebody who has no role on the project any more stays named until the name is changed
    owner: owner === undefined || Bun.deepEquals(owner, step.owner) ? step.owner : await whoOf(tx, projectId, owner, 'body.owner'),
    deputy: deputy === undefined || Bun.deepEquals(deputy, step.deputy) ? step.deputy : await whoOf(tx, projectId, deputy, 'body.deputy'),
    waitsFor: waitsFor === undefined ? step.waitsFor : waits(steps, step.id, waitsFor),
  }
  const list = placed(steps, next, after)
  noCircle(list)
  await writeSteps(tx, plan, steps, list, actor.userId, at)
  await said(tx, ctx, actor, plan, 'step_changed', 1)
  return plan
}

/** The steps without those in `gone`: what waited for one of them waits for what that one waited for. */
export function without<S extends { id: string; waitsFor: readonly string[] }>(steps: readonly S[], gone: ReadonlySet<string>): S[] {
  const by = new Map(steps.map((s) => [s.id, s]))
  const kept = (ids: readonly string[], seen: Set<string>): string[] =>
    ids.flatMap((id) => {
      if (!gone.has(id)) return [id]
      if (seen.has(id)) return []
      seen.add(id)
      return kept(by.get(id)?.waitsFor ?? [], seen)
    })
  return steps.filter((s) => !gone.has(s.id)).map((s) => (s.waitsFor.some((id) => gone.has(id)) ? { ...s, waitsFor: [...new Set(kept(s.waitsFor, new Set()))].slice(0, CUTOVER_LIMITS.waitsFor) } : s))
}

export async function deleteStep(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, stepId: string): Promise<PlanRow> {
  const { plan, steps, at } = await openPlan(tx, ctx, projectId, planId)
  const step = stepIn(steps, stepId)
  await writeSteps(tx, plan, steps, without(steps, new Set([step.id])), actor.userId, at)
  await said(tx, ctx, actor, plan, 'step_deleted', 1)
  return plan
}

// ---- what the agent proposes ----

/** Keeps `steps` as the plan's proposal, in place of one that nobody answered. The numbers of `waitsFor` were checked. */
export async function propose(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, steps: CutoverProposedStep[]): Promise<PlanRow> {
  const { plan, at } = await openPlan(tx, ctx, projectId, planId)
  const proposal = { id: Bun.randomUUIDv7(), at: at.toISOString(), steps }
  await writeProposal(tx, plan.id, proposal, at)
  await said(tx, ctx, actor, plan, 'proposed', steps.length)
  return { ...plan, proposal }
}

const sameName = (a: string, b: string) => a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase()

export async function acceptProposal(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: AcceptCutoverProposalBody): Promise<PlanRow> {
  const { plan, steps, at } = await openPlan(tx, ctx, projectId, planId)
  const { proposal } = plan
  if (!proposal || proposal.id !== body.proposalId.toLowerCase()) throw refused('cutover_proposal_gone', 'The proposal was answered, or there is a newer one.')
  if (body.steps?.some((n) => n > proposal.steps.length)) throw invalid('body.steps', 'names a step that is not in the proposal')
  const people = await namedPeople(tx, projectId)
  const all = proposal.steps.map((s): StepRow => {
    const person = s.owner === undefined ? undefined : people.filter((p) => sameName(p.name, s.owner!))
    return {
      id: Bun.randomUUIDv7(),
      version: 1,
      kind: s.kind,
      name: s.name,
      // a name that is one person's on this project is that person
      owner: s.owner === undefined ? null : person?.length === 1 ? { userId: person[0]!.id } : { name: s.owner },
      deputy: null,
      startsAt: null,
      minutes: s.minutes,
      waitsFor: [],
      check: s.check ?? null,
      undo: s.undo ?? null,
      conditions: s.conditions,
    }
  })
  const there = new Set(steps.map((s) => s.id))
  proposal.steps.forEach((s, n) => {
    // a step of the plan that was deleted since holds nothing up
    all[n]!.waitsFor = [...new Set([...s.waitsFor.map((w) => all[w - 1]!.id), ...(s.waitsForPlan ?? []).filter((id) => there.has(id))])].slice(0, CUTOVER_LIMITS.waitsFor)
  })
  const left = body.steps ? new Set(all.filter((_, n) => !body.steps!.includes(n + 1)).map((s) => s.id)) : new Set<string>()
  const taken = without(all, left)
  if (steps.length + taken.length > CUTOVER_LIMITS.steps) throw limitReached(ctx, 'cutover_steps', CUTOVER_LIMITS.steps)
  await writeSteps(tx, plan, steps, [...steps, ...taken], actor.userId, at)
  await writeProposal(tx, plan.id, null, at)
  await said(tx, ctx, actor, plan, 'proposal_accepted', taken.length)
  return { ...plan, proposal: null }
}

export async function dropProposal(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, proposalId: string): Promise<PlanRow> {
  const { plan, at } = await openPlan(tx, ctx, projectId, planId)
  if (plan.proposal?.id !== proposalId.toLowerCase()) return plan
  await writeProposal(tx, plan.id, null, at)
  await said(tx, ctx, actor, plan, 'proposal_refused', plan.proposal.steps.length)
  return { ...plan, proposal: null }
}

/** The people with a role of their own on the project, by name. */
async function namedPeople(tx: OrgTx, projectId: string): Promise<{ id: string; name: string }[]> {
  return tx.named('specs.cutover.people')<{ id: string; name: string }>`
    select u.id, u.display_name as name from spec_project_members m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.project_id = ${projectId} and u.display_name is not null`
}
