/**
 * The step `workbench` (TOL-4, docs/agents/workbench.md): an agent works on a computer of its own, a sealed box with a shell and a folder. It is an agent
 * step like every other one, with the tools of its workbench beside those of the package. What it does there goes through `../workbenches`, which knows the
 * stops, the rules of the area, the people and the record. An agent that has a workbench as a tool gets it in `../agent-step`.
 */
import { PACKAGE_LIMITS, type WorkbenchStep } from '@nexgile/agent-spec/schema'
import { type AgentStepResult, memoryProblem, outOfTime, proposeAfter, runAgentStep, TO_REPAIR, type ToRepair } from '../agent-step/index.ts'
import type { Actor, Json, JsonObject, SentencesRule } from '../contracts/index.ts'
import { limitsWithin } from '../plans/requests.ts'
import type { StoredWorkbenches } from '../workbenches/desk.ts'
import { workbenchTools } from '../workbenches/tools.ts'
import { benchRules } from '../workbenches/words.ts'
import { workOnBench } from '../workbenches/work.ts'
import { agentRequest, askedOfAnswers, mustFit } from './attempts.ts'
import { budgetsOver, sharedBudgets } from './budgets.ts'
import { lengthOf } from './checked.ts'
import { StepProblem } from './problems.ts'
import { type Done, hasActed, OVERDUE, type Work } from './work.ts'
import type { WorkflowRun } from './workflow-run.ts'

/** What a step needs of `StoredWorkbenches`. */
export type WorkbenchesOfRun = Pick<StoredWorkbenches, 'whyNot' | 'begin' | 'act' | 'end' | 'endAll' | 'filesOf'>

export async function workbench(run: WorkflowRun, work: Work<WorkbenchStep>): Promise<Done> {
  const { step, name, frame } = work
  const { ctx, services, scope, start, checked: { pkg } } = run
  const { workbenches, journal, agents } = services
  const { input: takes } = pkg.agents[step.agent]!
  const input = run.input(work, takes)
  const ofStep = agents.budgetOf(step.budget)
  const mostMs = lengthOf(step.timeout)

  /** The workbench is there for this attempt, or nobody begins. */
  const begins = async (): Promise<{ retries: number; waitsForRepair: ToRepair[]; sourcesRule: SentencesRule | null }> => {
    const why = workbenches ? await workbenches.whyNot(scope, step.workbench) : 'This Runtime has no workbenches for agents.'
    if (why !== null) throw new StepProblem('no_workbench', why)
    return { retries: ctx.retries, waitsForRepair: [...TO_REPAIR], ...(await askedOfAnswers(run)) }
  }
  const begun = await run.first(work, input, async () => {
    await mustFit(run, input, takes, `the agent "${step.agent}"`)
    const problem = memoryProblem(pkg, step.agent, (input as Extract<typeof input, { value: unknown }>).value)
    if (problem) throw new StepProblem('input', problem)
    return begins()
  })
  if (begun === null) return OVERDUE
  const { value, rests } = input as { value: JsonObject; rests: readonly string[] }
  const budgets = sharedBudgets(budgetsOver(start, pkg, ctx.retries), pkg, agents)
  const actor: Actor = { kind: 'agent', id: step.agent }
  let { retries, sourcesRule } = begun.value
  let waited = 0
  const waiting = (what: 'waits' | 'works') => () => run.durable(`${name.key}@${what}-${++waited}`, async () => (await (what === 'waits' ? journal.stepWaits(scope, name) : journal.stepWorks(scope, name)), null))

  for (let attempt = 1; ; attempt++) {
    const key = attempt === 1 ? name.key : `${name.key}/attempt-${attempt}`
    const { agent: { team: _team, workbench: _own, ...agent }, ...request } = agentRequest(run, step, key, value, rests, sourcesRule)
    const begins1 = {
      title: step.title, mostMs, mostUsd: ofStep.costUsd, forPerson: start.forPerson,
      work: workOnBench({ stepId: step.id, workflowId: start.workflow, agentId: step.agent, bench: step.workbench, given: request.files.map(({ id }) => id) }),
    }
    // people see the workbench from here on, and its box begins with the first command
    await run.durable(`${key}@workbench`, async () => (await workbenches!.begin(scope, name.key, begins1), null))
    const own = workbenchTools({ ctx, desk: workbenches!, scope, step: name.key, actor, of: step.workbench, begins: begins1, until: frame.deadline, waits: waiting('waits'), works: waiting('works') })
    const asked = {
      ...request, own, onBench: true as const, budgets, until: frame.deadline, allowed: run.allowed, waitsForRepair: begun.value.waitsForRepair,
      part: { ...benchRules(step.workbench, step.goal), data: [], last: LAST },
      agent: { ...agent, limits: limitsWithin(agent.limits, { budget: ofStep, activeMs: mostMs }, Infinity) },
    }
    const result: AgentStepResult = await runAgentStep(asked, { ctx, ...services })
    // nobody can see from outside whether a command has loaded something or sent it
    if (step.workbench.network?.sites || result.receipts.length > 0 || (result.kind === 'failed' && result.code === 'action_unknown')) hasActed(step.id, frame.stretch)
    if (result.kind === 'failed' && result.code === 'overdue') {
      await run.durable(`${key}@over`, async () => (await workbenches!.end(scope, name.key), null))
      return OVERDUE
    }
    const seen = retries
    const kept = await run.durable(`${key}@end`, async (): Promise<{ output: Json; rests: string[] } | { again: true; retries: number; sourcesRule: SentencesRule | null }> => {
      await workbenches!.end(scope, name.key)
      if (result.kind === 'done') {
        const files = await workbenches!.filesOf(scope, name.key)
        return run.writeDone(work, { result: result.output, files: files.slice(0, PACKAGE_LIMITS.filesOfWorkbench) }, result.observationIds)
      }
      // a person let this step go again, and it goes on in the same folder
      if (ctx.retries > seen) return { again: true, ...(await begins()) }
      const { code, attemptId } = result
      const message = code === 'too_slow' ? outOfTime({ ...agent.limits, activeMs: Math.min(agent.limits.activeMs, mostMs) }).message : result.message
      throw new StepProblem(code, attemptId === null ? message : `${message} (attempt ${attemptId})`)
    })
    if ('output' in kept) {
      if (result.kind === 'done') await proposeAfter(asked, result, { ctx, ...services })
      return { kind: 'done', ...kept }
    }
    ;({ retries, sourcesRule } = kept)
  }
}

const LAST = 'Do this work on your workbench. When it is done and checked, hand out the finished files and give your answer.'
