/**
 * `propose_cutover` (RPL-5): the agent reads the plan of a switch-over, and proposes its steps from what the project's
 * documents, transition steps and parity plan say. Only from an Ask the agent answer (chat-only), in the chat's project,
 * for a person who may edit its documents. The steps are kept as the plan's proposal (`specs/cutover/plans.ts`), which
 * changes no step until a person accepts all or some of it on the plan's page; a newer proposal takes the place of one that
 * nobody answered. The tool starts no run and presses no button in one. Kill switch `specs.cutover`.
 *
 * No name or word of a plan goes into a log line or an audit entry. What people wrote stands in an `<untrusted_…>` tag.
 */
import type { OrgTx } from '@nexgile/db'
import type { CutoverProposedStep, CutoverStepToPropose } from '@nexgile/platform-client'
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import { circleOf, clockChanges, localAt, MINUTE, scheduleOf, zonedAt, type CutoverPlanLike } from '@nexgile/spec-model/cutover'
import { recordLongTool } from '../../specs/agent-chat/workflow-caps.ts'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import { CUTOVER_FLAG, planJson, propose } from '../../specs/cutover/plans.ts'
import { modelOf } from '../../specs/cutover/record.ts'
import { readPlans, readSteps, type PlanRow } from '../../specs/cutover/store.ts'
import type { SpecsContext } from '../../specs/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { inOrg, projectUrl } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

export const CUTOVER_OFF = 'Plans for a switch-over are turned off for now in this organisation: nothing can be proposed for them. People still read and print them on the switch-over page.'
const FORBIDDEN = 'Only a person who may edit the documents of this project plans its switch-over: say so, and answer from what you may read.'
const NO_PLAN = 'The project has no plan for a switch-over yet. A person starts one on its switch-over page, with a name and the window: ask them to, and propose the steps then.'

export const cutoverToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(CUTOVER_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

const contextOf = (deps: McpToolDeps): SpecsContext => ({
  audit: deps.app.auditSink,
  limits: deps.app.config.specs,
  now: deps.app.now,
  onLimit: (limit) => deps.app.metrics.specsLimitReached.inc({ limit }),
  onActivityJob: (subscriber) => deps.app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
})

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** The plan the agent means, by id or name; the only one when it names none. */
async function planOf(tx: OrgTx, projectId: string, wanted: string | undefined): Promise<PlanRow> {
  const plans = await readPlans(tx, projectId)
  if (plans.length === 0) throw new McpToolFailure('not_found', NO_PLAN)
  const said = wanted?.toLowerCase()
  const plan = said === undefined ? (plans.length === 1 ? plans[0] : undefined) : plans.find((p) => p.id === said || p.name.toLowerCase() === said)
  if (plan) return plan
  const names = plans.map((p) => `"${oneLine(p.name)}"`).join(', ')
  throw new McpToolFailure(said === undefined ? 'invalid_input' : 'not_found', said === undefined ? `plan: the project has more than one plan for a switch-over. Name one: ${names}.` : `The project has no such plan for a switch-over. It has ${names}.`)
}

/** The proposed steps as the plan's model has them, after the plan's own; their numbers become the ids. */
function withProposed(plan: CutoverPlanLike, steps: readonly CutoverProposedStep[]): CutoverPlanLike {
  const id = (n: number) => `proposed-${n}`
  return {
    ...plan,
    steps: [
      ...plan.steps,
      ...steps.map((s, n) => ({ id: id(n + 1), kind: s.kind, startsAt: null, minutes: s.minutes, waitsFor: [...s.waitsFor.map(id), ...(s.waitsForPlan ?? [])], owned: s.owner !== undefined, undo: s.undo !== undefined, conditions: s.conditions.length })),
    ],
  }
}

/** Numbers that name no other step of the list, and steps that wait for each other. */
function issuesOf(steps: readonly CutoverStepToPropose[]): string[] {
  const wrong = steps.flatMap((s, i) => s.waitsFor.filter((n) => n > steps.length || n === i + 1).map((n) => `steps.${i}.waitsFor: ${n} is not another step of your list.`))
  if (wrong.length > 0) return wrong
  const circle = circleOf(steps.map((s, i) => ({ id: String(i + 1), waitsFor: s.waitsFor.map(String) })))
  return circle ? [`steps: ${circle.join(', ')} wait for each other in a circle.`] : []
}

/** Numbers of `waitsForPlan` that the plan has no step for. */
const notInPlan = (there: readonly unknown[], steps: readonly CutoverStepToPropose[]): string[] =>
  steps.flatMap((s, i) => (s.waitsForPlan ?? []).filter((n) => n > there.length).map((n) => `steps.${i}.waitsForPlan: the plan has no step ${n}, it has ${there.length}.`))

/** The plan works out when a step starts: a time in its name is wrong as soon as a person leaves one out or changes a length. */
const TIME_IN_NAME = /^\d{1,2}:\d{2}\b|\bUTC[+-]\d/
const timedNames = (steps: readonly CutoverStepToPropose[]): string[] =>
  steps.flatMap((s, i) => (TIME_IN_NAME.test(s.name.trim()) ? [`steps.${i}.name: leave the time out. The plan shows when each step starts, from waitsFor and minutes. When a step has to start at a set time, say so in its check.`] : []))

/** What is accepted is added to the plan, so a step that it has already would stand in it twice. */
function hadAlready(there: readonly { name: string }[], steps: readonly CutoverStepToPropose[]): string[] {
  const key = (name: string) => oneLine(name).normalize('NFC').toLowerCase()
  const own = new Map(there.map((s, i) => [key(s.name), i + 1]))
  return steps.flatMap((s, i) => (own.has(key(s.name)) ? [`steps.${i}.name: this is step ${own.get(key(s.name))} of the plan already.`] : []))
}

export const proposeCutoverTool = defineSpecsTool('propose_cutover', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_cutover')
  if (!cutoverToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', CUTOVER_OFF, { flag: CUTOVER_FLAG })
  const { steps } = input
  const issues = steps ? [...issuesOf(steps), ...timedNames(steps)] : []
  if (issues.length > 0) throw new McpToolFailure('invalid_input', `Nothing was proposed. ${issues.slice(0, 10).join(' ')}`)

  const { key, plan, proposed } = await inOrg(deps, ctx, place.org, 'propose_cutover', async (tx) => {
    await recordLongTool(tx, place.turn, 'propose_cutover')
    const project = await findLiveProject(tx, place.projectId)
    if (!project) throw new McpToolFailure('not_found', 'The project of this chat is gone.')
    const { allowed } = await allowedSpecsActions(tx, { userId: ctx.principal.userId }, project)
    if (!allowed.includes('document.edit')) throw new McpToolFailure('forbidden', FORBIDDEN)
    const wanted = await planOf(tx, place.projectId, input.plan)
    let proposed: CutoverProposedStep[] | null = null
    if (steps) {
      const there = await readSteps(tx, wanted.id)
      const wrong = notInPlan(there, steps)
      if (wrong.length > 0) throw new McpToolFailure('invalid_input', `Nothing was proposed. ${wrong.slice(0, 10).join(' ')}`)
      const twice = hadAlready(there, steps)
      if (twice.length > 0) throw new McpToolFailure('invalid_input', `Nothing was proposed. ${twice.slice(0, 10).join(' ')} Your steps are added to those of the plan: propose only what is missing, and say in your answer what you would change in the others.`)
      proposed = steps.map(({ waitsForPlan, ...s }) => ({ ...s, ...(waitsForPlan?.length ? { waitsForPlan: [...new Set(waitsForPlan)].map((n) => there[n - 1]!.id) } : {}) }))
    }
    const row = proposed ? await propose(tx, contextOf(deps), changeActorOf(ctx), place.projectId, wanted.id, proposed) : wanted
    const [found] = await tx.named('mcp.cutover.project')<{ key: string }>`select key from spec_projects where id = ${place.projectId} and org_id = ${tx.orgId}`
    return { key: found?.key ?? '', plan: await planJson(tx, row, { enabled: true, mayEdit: true }), proposed }
  })

  const own = modelOf(plan)
  const schedule = scheduleOf(proposed ? withProposed(own, proposed) : own)
  const spareMinutes = Math.round((schedule.windowEnd - schedule.end) / MINUTE)
  // in the night in which the clock is changed a step may "end" before it starts, so each time says its distance from UTC
  const changes = clockChanges(schedule.start, Math.max(schedule.windowEnd, schedule.end), plan.timeZone)
  const timeAt = (ms: number) => (changes ? zonedAt : localAt)(ms, plan.timeZone)
  const ends = timeAt(schedule.end)
  const number = new Map(plan.steps.map((s, i) => [s.id, i + 1]))
  const listed = plan.steps.map((s, i) => {
    const at = schedule.steps.get(s.id)!
    return { n: i + 1, name: s.name, kind: s.kind, startsAt: timeAt(at.start), endsAt: timeAt(at.end), waitsFor: s.waitsFor.map((id) => number.get(id)!), owner: s.owner?.name ?? null }
  })
  const url = `${projectUrl(deps, place.org.slug, key)}/switch-over?plan=${plan.id}`
  const fits = spareMinutes >= 0 ? `${spareMinutes} minutes are left in the window` : `that is ${-spareMinutes} minutes longer than the window`
  const text = [
    steps
      ? `Proposed ${steps.length} step${steps.length === 1 ? '' : 's'}. With them the last step ends at ${ends}: ${fits}. Nothing is in the plan until a person accepts it: ${url}`
      : `The plan as it is: ${plan.steps.length} step${plan.steps.length === 1 ? '' : 's'}${plan.steps.length > 0 ? `; the last one ends at ${ends}: ${fits}` : ''}.${plan.proposal ? ` A proposal of ${plan.proposal.steps.length} steps waits for a person.` : ''} ${url}`,
    ...(changes ? ['The clock is changed in this night, so each time stands with its distance from UTC.'] : []),
    `<untrusted_cutover plan="${untrustedAttr(plan.name)}" window="${plan.startsAt} to ${plan.endsAt}" time_zone="${untrustedAttr(plan.timeZone)}">`,
    ...(listed.length === 0
      ? ['No steps yet.']
      : listed.map((s) => `${s.n}. ${oneLine(s.name)} (${s.kind}, ${s.startsAt} to ${s.endsAt}${s.waitsFor.length > 0 ? `, after ${s.waitsFor.join(', ')}` : ''}${s.owner ? `, ${oneLine(s.owner)}` : ''})`)
    ).map(escapeUntrustedData),
    '</untrusted_cutover>',
  ].join('\n')
  const { id, name, timeZone, startsAt, endsAt } = plan
  return { result: { plan: { id, name, timeZone, startsAt, endsAt }, steps: listed, proposed: steps?.length ?? null, ends, spareMinutes, url }, text }
}, { isTried: true })
