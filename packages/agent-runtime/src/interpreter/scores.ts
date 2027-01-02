/** The steps that work with scores (FLW-6): `../scores` does the work, and here stands what surrounds it in a run. */
import { evaluateValue } from '@nexgile/agent-spec/expr'
import { type ClassifyStep, type ImproveStep, type RankStep, type Retry } from '@nexgile/agent-spec/schema'
import { evaluateRule } from '@nexgile/agent-spec/tables'
import { type AgentStepRequest, type AgentStepResult, decideAfter, fitsBefore, memoryProblem, proposeAfter, runAgentStep, type SharedBudget, TO_REPAIR, type ToRepair } from '../agent-step/index.ts'
import { filesOf } from '../agent-step/input-files.ts'
import type { Json, JsonObject } from '../contracts/index.ts'
import * as scores from '../scores/index.ts'
import { withDeeds } from './deeds.ts'
import { agentRequest, askedByRules, type AskedByRules, FINAL_FOR_AGENTS, later, mayGoAgain, mustFit } from './attempts.ts'
import { budgetsOver, sharedBudgets } from './budgets.ts'
import { lengthOf } from './checked.ts'
import { knownValues } from './hidden.ts'
import { asksOther } from './others.ts'
import { notReadable, StepProblem } from './problems.ts'
import { ruleDecidedBy, whyNotVariant } from './rule-decided.ts'
import { type Done, OVERDUE, type Read, type Work } from './work.ts'
import type { WorkflowRun } from './workflow-run.ts'

/** The longest time that a model works on one question when the package names none, with its repairs. */
const QUESTION_MS = 300_000

/** Which of some classes something belongs to, and how sure that is. */
export function classify(run: WorkflowRun, work: Work<ClassifyStep>): Promise<Done> {
  const { step, frame } = work
  const of = run.given(step, frame, 'of')
  const input = 'problem' in of ? of : { value: { of: of.value }, rests: of.rests }
  return untilDone(run, work, input, async ({ of: is }, key, asker) => scores.classify(step, is!, key, asker, { ...run.services, ctx: run.ctx }))
}

/** A list in the order of what counts. */
export function rank(run: WorkflowRun, work: Work<RankStep>): Promise<Done> {
  const { step, frame } = work
  const list = run.expression(step, frame, 'items')
  const items = 'problem' in list ? [] : ((list.value ?? []) as Json[])
  const tooMany = items.length > step.max ? new StepProblem('too_many_items', `The list has ${items.length} entries, and the step takes at most ${step.max}. None of them was looked at.`) : null
  const input = 'problem' in list ? list : tooMany ? { problem: tooMany } : { value: { items }, rests: list.rests }
  return untilDone(run, work, input, async ({ items: all }, key, asker) => scores.rank(step, all as Json[], key, asker, { ...run.services, ctx: run.ctx }))
}

/** Several answers of an agent to the same input, and the best one. */
export async function improve(run: WorkflowRun, work: Work<ImproveStep>): Promise<Done> {
  const { step, name, frame } = work
  const { services, scope, start, checked: { pkg } } = run
  const takes = pkg.agents[step.agent]!.input
  const input = run.input(work, takes)
  const mayBegin = async () => {
    await mustFit(run, input, takes, `the agent "${step.agent}"`)
    const problem = memoryProblem(pkg, step.agent, (input as Extract<typeof input, { value: unknown }>).value)
    if (problem) throw new StepProblem('input', problem)
  }
  const { score: by } = step
  const most = 'judges' in by ? String(scores.scaleOf(pkg, by.judges).most) : mostOfRule(run, by)
  const tellsThings = 'judges' in by && scores.needThings(pkg, by.judges)
  /** The answers that are there, by their keys. */
  const there = new Map<string, { asked: AgentStepRequest; result: Extract<AgentStepResult, { kind: 'done' }> }>()
  const done = await untilDone(run, work, input, async (value, key, asker, { nth, rests, waitsForRepair, sourcesRule, fitRules, ownData, promised, danger, onlyThanks, sameLetter }) => {
    const { shared: budgets, until, waitsForModel } = asker
    // for whoever reads the run, each answer is one more attempt of this step. The keys go on when a person lets the step go again
    const keyOf = (number: number) => `${name.key}/attempt-${(nth - 1) * step.max + number}`
    const ofAll = { budgets, until, allowed: asker.allowed, waitsForModel, waitsForRepair }
    // what came in is the same for all of the answers, so it is looked at once
    const fits = fitRules ? await fitsBefore({ ...agentRequest(run, step, `${key}/before`, value, rests, { sourcesRule, fitRules }), ...ofAll }, { ...services, ctx: run.ctx }) : null
    if (fits?.kind === 'failed') return fits
    return scores.improve(step, keyOf, { scope, workflowId: start.workflow, step: name.key, most, rests, budgets, isFinal: (code) => FINAL_FOR_AGENTS.has(code) || FINAL_FOR_SCORES.has(code) }, {
      ctx: run.ctx,
      record: services.record,
      make: async (key, draft, observationIds) => {
        const request = await withDeeds(run, work, agentRequest(run, step, key, value, observationIds, { sourcesRule, ...(ownData && { ownData }), ...(promised && { promised }), ...(danger && { danger }), ...(onlyThanks && { onlyThanks }), ...(sameLetter && { sameLetter }) }))
        const { limits } = request.agent
        const activeMs = step.timeout === undefined ? limits.activeMs : Math.min(limits.activeMs, lengthOf(step.timeout))
        const asked: AgentStepRequest = { ...request, asksOther: asksOther(run, work), draft, ...ofAll, ...(fits?.only && { onlyPart: fits.only }), ...(tellsThings && { tellsThings }), agent: { ...request.agent, limits: { ...limits, activeMs } } }
        const result = await runAgentStep(asked, { ...services, ctx: run.ctx })
        run.hasWritten(result)
        if (result.kind === 'done') there.set(key, { asked, result })
        return result
      },
      score: (key, { output, messages, things }, writers) =>
        'judges' in by
          ? scores.scoreByJudges(pkg, by.judges, key, { agentId: step.agent, input: value, answer: output, messages, things, hasFiles: filesOf(takes, value).length > 0, writers }, asker, { ...services, ctx: run.ctx })
          : scoreByRule(run, work, by, key, output),
      decide: (key) => decideAfter(there.get(key)!.asked, there.get(key)!.result, { ...services, ctx: run.ctx }),
    })
  }, mayBegin)
  // each answer has read the same case, so a model looks through it once: after the last answer, as after the one answer of an agent step. The
  // first of the answers in the order of their keys, because two of a round end in any order, and a program that goes on has to ask the same again
  const [first] = [...there.keys()].sort((one, other) => numberOf(one) - numberOf(other))
  if (done.kind === 'done' && first !== undefined) await proposeAfter(there.get(first)!.asked, there.get(first)!.result, { ...services, ctx: run.ctx })
  return done
}

const numberOf = (key: string): number => Number(key.slice(key.lastIndexOf('-') + 1))

/** Failures of a judgement that every other answer would meet too. */
const FINAL_FOR_SCORES: ReadonlySet<string> = new Set(['judge_is_writer', 'judge_too_long', 'rule_not_in_use', 'no_box', 'code_refused'])

type ByRule = Extract<ImproveStep['score'], { rule: string }>

function mostOfRule(run: WorkflowRun, { rule, field }: ByRule): string | null {
  const { maximum } = (run.checked.rule(rule).rule.output.properties[field] ?? {}) as { maximum?: number | string }
  return maximum === undefined ? null : String(maximum)
}

/** The rule decides about the true values, as in a step of its own, and the record gets what it decided. */
async function scoreByRule(run: WorkflowRun, { step, name, frame }: Work<ImproveStep>, { rule, field }: ByRule, key: string, output: Json): Promise<scores.Scored> {
  const checked = run.checked.rule(rule)
  const part = run.checked.partOf('value', step, 'score', 'with')
  const given = part ? evaluateValue(part.checked, { ...run.values(frame), output }) : null
  const scored = await run.durable(`${key}/score`, async (): Promise<JsonObject> => {
    const why = await run.services.rules.whyNot(run.scope, run.checked.pkg.rules[rule]!)
    if (why !== null) return { code: 'rule_not_in_use', message: `The rule "${rule}" cannot be used. ${why}` }
    if (given && !given.ok) return { code: 'expression', message: notReadable(['score', 'with', ...given.problem.path], given.problem).says }
    const input = (given?.value ?? {}) as JsonObject
    const known = await run.forRule(input)
    const result = evaluateRule(checked, known.value, known.run, known.hides)
    const whyNoVariant = await whyNotVariant(run.services.rules, run.scope, checked, result)
    if (whyNoVariant !== null) return { code: 'rule_not_in_use', message: whyNoVariant }
    if (!result.ok) return { code: result.code, message: result.message }
    const says = known.hide(result.output)
    await run.services.record.append({
      scope: run.scope, eventKey: `rule.decided:${key}`, actor: run.actor,
      event: ruleDecidedBy(checked, { step: name.key, rule }, input, result, known.hide),
    })
    return { says }
  })
  if ('code' in scored) return { kind: 'none', code: String(scored['code']), message: String(scored['message']) }
  const says = scored['says'] as JsonObject
  const score = says[field]
  if (typeof score !== 'number' && !/^-?\d+(\.\d+)?$/.test(String(score))) return { kind: 'none', code: 'no_score', message: `The rule "${rule}" gave no number in "${field}".` }
  const others = Object.entries(says).filter(([other]) => other !== field).map(([other, value]) => `${other}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
  return { kind: 'scored', score: String(score), said: others.length > 0 ? others.join('; ') : `${run.checked.pkg.rules[rule]!.title}.`, judges: [] }
}

/** Which attempt of the step it is, from 1, and what every one of them has. */
interface Attempt extends AskedByRules {
  nth: number
  rests: readonly string[]
  waitsForRepair: readonly ToRepair[]
}
type Result = { kind: 'done'; output: Json; rests?: readonly string[] } | { kind: 'failed'; code: string; message: string; attemptId?: string | null }

/**
 * Asks until there is a result: once more when the package wants it after a failure, or when a person lets the step go again. All attempts of the
 * package share the budget of the step; whoever lets it go again gives it once more, as with the budget of a case.
 */
async function untilDone<Value extends JsonObject>(
  run: WorkflowRun,
  work: Work<ClassifyStep | RankStep | ImproveStep>,
  input: Read<Value>,
  ask: (value: Value, key: string, asker: scores.Asker, attempt: Attempt) => Promise<Result>,
  mayBegin: () => Promise<void> = async () => {},
): Promise<Done> {
  const { step, name, frame } = work
  const { ctx, services, scope, start, checked } = run
  const begun = await run.first(work, input, async () => {
    await mayBegin()
    return { retries: ctx.retries, waitsForRepair: [...TO_REPAIR], ...(await askedByRules(run, (input as Extract<typeof input, { value: unknown }>).value as Json)) }
  })
  if (begun === null) return OVERDUE
  const { value, rests } = input as Extract<typeof input, { value: unknown }>
  const waitsForModel = start.waitsForModels === true && !checked.answersFailureOf(step)
  const waitsForRepair = waitsForModel ? begun.value.waitsForRepair : []
  const own: SharedBudget = { runId: scope.runId, key: `${name.key}@step-${ctx.retries}`, owner: `The step "${step.id}"`, ...services.agents.budgetOf(step.budget) }
  const shared = [own, ...sharedBudgets(budgetsOver(start, checked.pkg, ctx.retries), checked.pkg, services.agents)]
  const retry: Retry | undefined = 'retry' in step ? step.retry : undefined
  const activeMs = step.timeout === undefined ? QUESTION_MS : lengthOf(step.timeout)
  let { retries, ...asks }: { retries: number } & AskedByRules = begun.value
  for (let nth = 1, failures = 0; ; nth++) {
    const key = nth === 1 ? name.key : `${name.key}/attempt-${nth}`
    const asker: scores.Asker = { scope, workflowId: start.workflow, step: name.key, title: step.title, shared, activeMs, until: frame.deadline, waitsForModel, waitsForRepair, allowed: [...run.allowed] }
    const result = await ask(value, key, asker, { ...asks, nth, rests, waitsForRepair })
    if (result.kind === 'failed' && result.code === 'overdue') return OVERDUE
    if (result.kind === 'failed') failures++
    const seen = retries
    const kept = await run.durable(`${key}@end`, async () => {
      if (result.kind === 'done') return run.writeDone(work, result.output, result.rests ?? rests)
      const { code, message, attemptId = null } = result
      const isWorthIt = failures < (retry?.attempts ?? 1) && mayGoAgain(retry, { code: code as never, receipts: [] })
      if (isWorthIt || ctx.retries > seen) return { again: true, retries: ctx.retries, by: isWorthIt ? 'package' : 'person', ...(await askedByRules(run, value as Json)) }
      throw new StepProblem(code, attemptId === null ? message : `${message} (attempt ${attemptId})`)
    })
    if ('output' in kept) return { kind: 'done', ...kept }
    ;({ retries, ...asks } = kept)
    if (kept.by === 'person') failures = 0
    else await ctx.sleepUntil(later(ctx.now(), lengthOf(retry!.wait) * 2 ** (failures - 1)))
  }
}
