/** The plans of a run (FLW-7), made from its events alone, for the page that shows how they grow: each job with its workers, each version with its reason, and what every part has cost. */
import type { Problem } from '@nexgile/agent-runtime/contracts'
import { type JobState, type PlanJob, type PlanPart, stateOfJob, ToldPlan, type ToldWorker } from '@nexgile/agent-spec/plans'
import { decimalOf, indexRun, type StepState, unitsOf } from './run-index.ts'
import { nameIn, type PlanOfStep, type RunEventView } from './types.ts'
import { placeOf, type Words } from './words.ts'

/** What models have cost, in US dollars. `unpriced`: the calls for whose model nobody has set a price. */
export interface PartCost { calls: number; usd: string; unpriced: number }

/** `waits`: nobody works, because a person has to look at the first plan. `looks`: the planner reads what has come. */
export type PlanStage = 'plans' | 'waits' | 'works' | 'looks' | 'whole' | 'done' | 'failed' | 'over'

export interface ShownPlan {
  /** The key of the step that plans: `offer`, or `offer/2` in a loop. */
  key: string
  title: string
  /** Where it stands in its loops. Empty outside of loops. */
  place: string
  /** Null: the release of the run is gone. */
  limits: PlanOfStep | null
  told: ToldPlan
  stage: PlanStage
  /** Why the step failed. */
  problem: Problem | null
  startedAt: string
  /** The workers that have begun, those of earlier attempts too, and those that are at work now. */
  begun: number
  atWork: number
  /** The workers at work that wait for a person, by their numbers: somebody has to approve an action or to answer a question. */
  waiting: ReadonlySet<number>
  cost: { all: PartCost; planner: PartCost; workers: PartCost; whole: PartCost; of: ReadonlyMap<number, PartCost> }
}

/** `offer/workers/3/attempt-2`: the plan of `offer`, and its worker 3. */
const WITHIN = /^(.+?)\/(?:(plan|together)-\d+|workers\/(\d+))(?:\/|$)/s

class Sum {
  calls = 0
  unpriced = 0
  private units = 0n
  add(usd: string | null): void {
    this.calls++
    if (usd === null) this.unpriced++
    else this.units += unitsOf(usd)
  }
  get(): PartCost {
    return { calls: this.calls, unpriced: this.unpriced, usd: decimalOf(this.units) }
  }
}

interface Costs { all: Sum; planner: Sum; workers: Sum; whole: Sum; of: Map<number, Sum> }

export function plansOf(events: readonly RunEventView[], words: Words): ShownPlan[] {
  const index = indexRun(events, words.names)
  const plans = new Map<string, { told: ToldPlan; costs: Costs; questions: Set<string>; asks: Map<string, number>; problem: Problem | null }>()
  const planOf = (key: string): NonNullable<ReturnType<(typeof plans)['get']>> => {
    const there = plans.get(key)
    if (there) return there
    const made = { told: new ToldPlan(key), costs: { all: new Sum(), planner: new Sum(), workers: new Sum(), whole: new Sum(), of: new Map<number, Sum>() }, questions: new Set<string>(), asks: new Map<string, number>(), problem: null }
    plans.set(key, made)
    return made
  }
  /** The worker in this key waits for a person. */
  const waits = (key: string, id: string): void => {
    const [, plan = '', , worker] = WITHIN.exec(key) ?? []
    if (worker !== undefined) plans.get(plan)?.asks.set(id, Number(worker))
  }
  for (const { event, at } of events) {
    switch (event.type) {
      case 'step.started':
        if (event.kind === 'plan') planOf(event.step)
        break
      case 'plan.made':
      case 'plan.told':
      case 'plan.ended':
        planOf(event.step).told.take(event, at)
        break
      case 'job.asked':
        planOf(event.plan).told.take(event, at)
        break
      case 'job.stopped':
      case 'step.finished': {
        const own = plans.get(event.step)
        if (own && event.type === 'step.finished') own.problem = event.problem
        const plan = WITHIN.exec(event.step)?.[1]
        if (plan !== undefined) plans.get(plan)?.told.take(event, at)
        break
      }
      case 'question.asked': {
        const plan = /^(.+)\/look-\d+$/s.exec(event.step)?.[1]
        if (plan !== undefined) plans.get(plan)?.questions.add(event.questionId)
        waits(event.step, event.questionId)
        break
      }
      case 'approval.asked':
        waits(event.requestKey, event.approvalId)
        break
      case 'model.called': {
        const [, key = '', part, worker] = WITHIN.exec(event.step) ?? []
        const costs = plans.get(key)?.costs
        if (!costs) break
        costs.all.add(event.costUsd)
        if (part) costs[part === 'plan' ? 'planner' : 'whole'].add(event.costUsd)
        else {
          const number = Number(worker)
          const own = costs.of.get(number) ?? new Sum()
          costs.of.set(number, own)
          own.add(event.costUsd)
          costs.workers.add(event.costUsd)
        }
        break
      }
    }
  }
  return [...plans].map(([key, { told, costs, questions, asks, problem }]) => {
    const { id, places } = placeOf(key)
    const workers = [...told.workers.values()]
    const atWork = workers.filter(({ state }) => state === 'works').length
    const step = index.steps.get(key)
    const isAsked = [...questions].some((question) => !index.isAnswered(question))
    const stage = stageOf(step, told, { atWork, isAsked, isOver: index.finished !== null })
    return {
      key, title: words.stepTitle(key), place: places.join('.'), limits: nameIn(words.names.steps, id)?.plan ?? null, told,
      stage, problem: stage === 'failed' ? problem : null, startedAt: step?.startedAt ?? told.versions[0]?.at ?? events[0]!.at, begun: workers.length, atWork,
      waiting: new Set([...asks].flatMap(([id, worker]) => (index.isAnswered(id) || told.workers.get(worker)?.state !== 'works' ? [] : [worker]))),
      cost: { all: costs.all.get(), planner: costs.planner.get(), workers: costs.workers.get(), whole: costs.whole.get(), of: new Map([...costs.of].map(([number, sum]) => [number, sum.get()])) },
    }
  })
}

function stageOf(step: StepState | undefined, told: ToldPlan, { atWork, isAsked, isOver }: { atWork: number; isAsked: boolean; isOver: boolean }): PlanStage {
  if (step?.result) return step.result === 'done' ? 'done' : step.result === 'failed' ? 'failed' : 'over'
  if (isOver) return 'over'
  if (told.ended) return 'whole'
  if (told.versions.length === 0) return 'plans'
  return isAsked ? 'waits' : atWork > 0 ? 'works' : 'looks'
}

/** `begun`: nobody works on it any more, although it never came to its end. */
export type ShownState = JobState | 'broken' | 'not_begun'
/** Whether anybody may still work on it. */
export const isOpen = (stage: PlanStage): boolean => stage === 'plans' || stage === 'waits' || stage === 'works' || stage === 'looks'

/** The state of a job as the page says it: when nobody works on the plan any more, nothing waits and nothing is at work. */
export function jobState(job: PlanJob, stage: PlanStage): ShownState {
  const state = stateOfJob(job)
  if (isOpen(stage) || (state !== 'works' && state !== 'waits')) return state
  return job.workers === 0 ? 'not_begun' : job.parts.some((part) => part.state === 'done') ? 'partly' : 'broken'
}

export interface ShownPart extends PlanPart {
  /** Null: nobody has begun. */
  by: ToldWorker | null
}
/** The shares of a job with their workers, and behind them the workers of its earlier attempts. */
export function partsOf(job: PlanJob, { workers }: ToldPlan): { now: ShownPart[]; before: ToldWorker[] } {
  const now = job.parts.map((part) => ({ ...part, by: part.worker === null ? null : (workers.get(part.worker) ?? null) }))
  const shown = new Set(now.map(({ worker }) => worker))
  return { now, before: [...workers.values()].filter((one) => one.job === job.id && !shown.has(one.number)) }
}
