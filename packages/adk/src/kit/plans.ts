/** An agent that plans its own work, in code: it writes a list of jobs, workers do them side by side, and it puts the results together (docs/agents/plans.md). */
import { outputOfPlan, type JobState, type StopOfPlan } from '@nexgile/agent-spec/plans'
import { toolNames, type AgentEntry } from './agent.ts'
import { objectOf, type AnswerClock, type Duration, type Field, type Shape } from './data.ts'
import { DescriptionError, inWords, isGroup, needs, only, said, type Compiler, type Ref, type Role } from './entry.ts'
import { isExpr, passedOn, type BooleanExpr, type IntegerExpr, type ListExpr, type NamedExpr, type ObjectExpr, type TextExpr } from './expr.ts'
import type { ActionEntry, ReadEntry, RuleEntry } from './map.ts'
import { budgetOf, type StepBudgetSpec, type Written } from './scores.ts'

export interface Planning {
  /** What has to be there at the end: 'One offer with a price for each part.' The planner reads it, and every plan is held against it. */
  goal: string
  /** What the workers may use, out of the tools of the agent. All of them when nothing is written. An empty list: they only think. */
  tools?: readonly Ref<ReadEntry | RuleEntry | ActionEntry>[]
  /** The most workers at the same time. */
  atOnce: number
  /** The most workers of the whole step. */
  max: number
  /** How often it makes a plan at most, with the first one. 3 when nothing is written, and 1 never changes the first one. */
  rounds?: number
  /** What one worker has at most. What is not written is as the agent has it. */
  worker?: { model?: string; maxModelCalls?: number; timeout?: Duration; budget?: StepBudgetSpec }
  /** A person looks at the first plan before anybody begins, and can change it with their words. */
  approval?: { to: Role; deadline: Duration; standIn?: Role; giveUp?: Duration; clock?: AnswerClock }
  /** What the plans, all workers and the end may cost together. When it is used up, what is there goes on. */
  budget: StepBudgetSpec
  /** The longest time of all of it. The time in which it waits for people does not count. */
  timeout?: Duration
}
/** What a step `plan` gives: the output of the agent, whether everything was done, what is missing, why it stopped, and what came of each job. */
export type Planned<Output extends Shape> = NamedExpr<{
  result: ObjectExpr<Output>
  complete: BooleanExpr
  missing: ListExpr<'text'>
  stopped: TextExpr<StopOfPlan>
  rounds: IntegerExpr
  jobs: ListExpr<{ readonly id: 'text'; readonly title: 'text'; readonly state: Field<{ kind: 'text'; of: JobState }, false>; readonly workers: 'integer' }>
}>

export const PLAN_FIELDS = ['goal', 'tools', 'atOnce', 'max', 'rounds', 'worker', 'approval', 'budget'] as const

export function planFields(id: string, agent: AgentEntry, input: unknown, how: Record<string, unknown>, compiler: Compiler): Written {
  needs(how, 'goal', 'atOnce', 'max', 'budget')
  const { goal, tools, atOnce, max, rounds, worker, approval, budget } = how
  return {
    fields: said({
      agent: agent.id,
      goal,
      with: isGroup(input) && !isExpr(input) && Object.keys(input).length === 0 ? undefined : passedOn(input, `the input of the step "${id}"`),
      tools: tools === undefined ? undefined : toolNames(compiler, tools as readonly Ref<ReadEntry>[], `tools of the step "${id}"`, 'reads', 'rules', 'actions'),
      at_once: atOnce,
      max,
      rounds,
      worker: worker === undefined ? undefined : workerOf(id, worker),
      approval: approval === undefined ? undefined : approvalOf(id, approval),
      budget: budgetOf(id, budget),
    }),
    output: outputOfPlan({ output: objectOf(agent.output) }),
  }
}

function workerOf(id: string, worker: unknown): object {
  if (!isGroup(worker)) throw new DescriptionError(`"worker" of the step "${id}" says what one worker has at most: { model: 'small', maxModelCalls: 8, timeout: '3m' }. This is ${inWords(worker)}.`)
  only(worker, `"worker" of the step "${id}"`, ['model', 'maxModelCalls', 'timeout', 'budget'])
  const { model, maxModelCalls, timeout, budget } = worker
  return said({ model, max_model_calls: maxModelCalls, timeout, budget: budget === undefined ? undefined : budgetOf(id, budget) })
}

function approvalOf(id: string, approval: unknown): object {
  if (!isGroup(approval)) throw new DescriptionError(`"approval" of the step "${id}" says who looks at the plan first: { to: role('sales-lead'), deadline: '4h' }. This is ${inWords(approval)}.`)
  only(approval, `"approval" of the step "${id}"`, ['to', 'deadline', 'standIn', 'giveUp', 'clock'])
  needs(approval, 'to', 'deadline')
  const { to, deadline, standIn, giveUp, clock } = approval
  return said({ to, deadline, stand_in: standIn, give_up: giveUp, clock })
}
