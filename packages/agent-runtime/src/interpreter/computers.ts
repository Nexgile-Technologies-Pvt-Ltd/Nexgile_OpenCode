/**
 * The step `computer` (SBX-4, docs/agents/computer.md): an agent works on a computer of its own, a sealed box with a browser for named sites. It is an
 * agent step like every other one, with the tools of its computer beside those of the package. What it does there goes through `../computers`, which
 * knows the stops, the rules of the area, the people and the record.
 */
import { type ComputerStep, KINDS_OF_WAY, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { type AgentStepRequest, type AgentStepResult, memoryProblem, outOfTime, proposeAfter, runAgentStep, TO_REPAIR, type ToRepair } from '../agent-step/index.ts'
import { fieldOfComputer, type StoredComputers, type WorkOfPackage } from '../computers/desk.ts'
import { ComputerGone, computerTools } from '../computers/tools.ts'
import { rulesOf } from '../computers/words.ts'
import type { Actor, Json, JsonObject } from '../contracts/index.ts'
import { limitsWithin } from '../plans/requests.ts'
import { withDeeds } from './deeds.ts'
import { agentRequest, askedByRules, type AskedByRules, mustFit } from './attempts.ts'
import { budgetsOver, sharedBudgets } from './budgets.ts'
import { lengthOf } from './checked.ts'
import { StepProblem } from './problems.ts'
import { type Done, hasActed, OVERDUE, together, type Work } from './work.ts'
import type { WorkflowRun } from './workflow-run.ts'

/** What a step needs of `StoredComputers`. */
export type ComputersOfRun = Pick<StoredComputers, 'whyNot' | 'begin' | 'act' | 'listsOf' | 'end' | 'endAll' | 'filesOf'>

type Failed = { code: string; message: string; attemptId: string | null }

export async function computer(run: WorkflowRun, work: Work<ComputerStep>): Promise<Done> {
  const { step, name, frame } = work
  const { ctx, services, scope, start, checked: { pkg } } = run
  const { computers, journal, agents } = services
  const { input: takes, mode } = pkg.agents[step.agent]!
  const input = run.input(work, takes)
  const first = step.browser.start === undefined ? null : run.text(step, frame, 'browser', 'start')
  const ofStep = agents.budgetOf(step.budget)
  const reads = mode === 'read'
  const ask = step.ask && { to: step.ask.to, ...(step.ask.stand_in !== undefined && { stand_in: step.ask.stand_in }), deadlineMs: lengthOf(step.ask.deadline), endMs: step.ask.give_up === undefined ? 2 * lengthOf(step.ask.deadline) : lengthOf(step.ask.give_up), ...(step.ask.clock !== undefined && { clock: step.ask.clock }) }
  const about: WorkOfPackage = { stepId: step.id, workflowId: start.workflow, agentId: step.agent, browser: step.browser, files: step.files === true, ask: ask ?? null, reads }

  /** The computer is there for this attempt, or nobody begins. */
  const begins = async (): Promise<{ retries: number; waitsForRepair: ToRepair[] } & AskedByRules> => {
    if (first !== null && 'problem' in first) throw first.problem
    const why = computers ? await computers.whyNot(scope, step.browser) : 'This Runtime has no computers for agents.'
    if (why !== null) throw new StepProblem('no_computer', why)
    await computers!.begin(scope, name.key, { title: step.title, mostMs: lengthOf(step.timeout), mostUsd: ofStep.costUsd, work: about, forPerson: start.forPerson })
    return { retries: ctx.retries, waitsForRepair: [...TO_REPAIR], ...(await askedByRules(run, (input as Extract<typeof input, { value: unknown }>).value)) }
  }
  const begun = await run.first(work, input, async () => {
    await mustFit(run, input, takes, `the agent "${step.agent}"`)
    const problem = memoryProblem(pkg, step.agent, (input as Extract<typeof input, { value: unknown }>).value)
    if (problem) throw new StepProblem('input', problem)
    return begins()
  })
  if (begun === null) return OVERDUE
  const { value, rests: ofInput } = input as { value: JsonObject; rests: readonly string[] }
  let rests = ofInput
  const budgets = sharedBudgets(budgetsOver(start, pkg, ctx.retries), pkg, agents)
  const actor: Actor = { kind: 'agent', id: step.agent }
  const rules = rulesOf(step, { sends: ask !== undefined && !reads, writes: step.files === true })
  let { retries, ...asks }: { retries: number } & AskedByRules = begun.value
  let waited = 0
  const waiting = (what: 'waits' | 'works') => () => run.durable(`${name.key}@${what}-${++waited}`, async () => (await (what === 'waits' ? journal.stepWaits(scope, name) : journal.stepWorks(scope, name)), null))
  const keys: string[] = []

  for (let attempt = 1; ; attempt++) {
    const key = attempt === 1 ? name.key : `${name.key}/attempt-${attempt}`
    keys.push(key)
    const own = computerTools({ ctx, desk: computers!, scope, step: name.key, actor, of: step, until: frame.deadline, waits: waiting('waits'), works: waiting('works') })
    const request = withFolder(await withDeeds(run, work, agentRequest(run, step, key, value, rests, asks)), step)
    let result: AgentStepResult | Failed
    let asked: AgentStepRequest | null = null
    try {
      const page = first === null ? null : await own.find((tool) => tool.name === 'open-page')!.call(`${key}/first-page`, { address: (first as { value: string }).value, why: 'The work begins here.' })
      const firstMs = page?.ms ?? 0
      asked = {
        ...request, own, budgets, until: frame.deadline, allowed: run.allowed, waitsForRepair: begun.value.waitsForRepair,
        part: { ...rules, data: page?.kind === 'told' ? [{ name: 'page', text: page.text }] : [] },
        agent: { ...request.agent, limits: limitsWithin(request.agent.limits, { budget: ofStep, activeMs: Math.max(1, lengthOf(step.timeout) - firstMs) }, Infinity) },
      }
      result = page?.kind === 'unknown' ? { code: 'action_unknown', message: page.message ?? '', attemptId: null } : await runAgentStep(asked, { ctx, ...services })
    } catch (error) {
      if (!(error instanceof ComputerGone)) throw error
      result = { code: error.code, message: error.says, attemptId: null }
    }
    if (ask !== undefined && !reads) hasActed(step.id, frame.stretch)
    if ('nowhere' in result) run.hasWritten(result)
    if ('code' in result && result.code === 'overdue') {
      await run.durable(`${key}@over`, async () => (await computers!.end(scope, name.key, false), null))
      return OVERDUE
    }
    const seen = retries
    const kept = await run.durable(`${key}@end`, async (): Promise<{ output: Json; rests: string[] } | ({ again: true; retries: number } & AskedByRules)> => {
      if ('output' in result && result.kind === 'done') {
        await computers!.end(scope, name.key, false)
        const files = step.files ? await computers!.filesOf(scope, fieldOfComputer(name.key), keys) : []
        return run.writeDone(work, { result: result.output, files: files.slice(0, PACKAGE_LIMITS.filesOfComputer) }, result.observationIds)
      }
      // what the sites remember of the visitor stays: a person can let this step go again
      await computers!.end(scope, name.key, true)
      if (ctx.retries > seen) return { again: true, ...(await begins()) }
      const { code, attemptId } = result as Failed
      // the first page took a part of the time, and the limit is the one of the package
      const message = code === 'too_slow' ? outOfTime({ ...request.agent.limits, activeMs: Math.min(request.agent.limits.activeMs, lengthOf(step.timeout)) }).message : (result as Failed).message
      throw new StepProblem(code, attemptId === null ? message : `${message} (attempt ${attemptId})`)
    })
    if ('output' in kept) {
      if (asked && 'output' in result && result.kind === 'done') await proposeAfter(asked, result, { ctx, ...services })
      return { kind: 'done', ...kept }
    }
    ;({ retries, ...asks } = kept)
    // its files are there for the next attempt, and go out with what that one says
    if ('observationIds' in result) rests = together(rests, result.observationIds)
  }
}

/** With `files`, the agent has a folder: it opens what lies there and writes into it, also when its own file does not say so. Without, it writes nothing. */
function withFolder(request: AgentStepRequest, { files, commands }: Pick<ComputerStep, 'files' | 'commands'>): AgentStepRequest {
  const { writes, calculate: _calculate, team: _team, ...agent } = request.agent
  if (!files) return { ...request, agent }
  return {
    ...request,
    agent: {
      ...agent, opensFiles: true, writes: writes ?? { kinds: [...KINDS_OF_WAY.content, ...KINDS_OF_WAY.rows], templates: [] },
      ...(commands && { calculate: { seconds: commands.seconds, ...(commands.memory_mb !== undefined && { memoryMb: commands.memory_mb }) } }),
    },
  }
}
