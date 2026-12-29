/**
 * The plan as the record of a run tells it, event after event (docs/agents/run-record.md): for the pages that show how it grows. The step itself keeps its plan in
 * memory (`plan.ts`), and both come to the same.
 */
import { NO_PLAN, nextPlan, type PartState, type Plan, type StopOfPlan, withOutcome } from './plan.ts'

/** The events that tell of a plan, as far as somebody may read them: what is personal can be missing. */
export type PlanEvent =
  | { type: 'plan.made'; step: string; version: number; why?: string; enough: boolean; missing?: string[]; jobs?: Array<{ id: string; title: string; what: string; parts: string[]; needs: string[]; tools: string[] }> }
  | { type: 'job.asked'; step: string; plan: string; job: string; part?: string }
  | { type: 'job.stopped'; step: string }
  | { type: 'plan.told'; step: string; person: string; words?: string }
  | { type: 'plan.ended'; step: string; stopped: StopOfPlan; complete: boolean; missing?: string[] }
  | { type: 'step.finished'; step: string; result: string; output?: unknown; problem?: { code: string; message?: string } | null }

export interface ToldVersion {
  version: number
  at: string
  why: string
  /** The planner said that nothing more has to be done. */
  enough: boolean
  missing: string[]
  /** How many jobs it left to do. */
  jobs: number
}
export interface ToldWorker {
  number: number
  /** Its own step in the run: `offer/workers/12`. */
  step: string
  job: string
  /** Empty: all of the job. */
  part: string
  state: Exclude<PartState, 'waits'>
  /** A person has stopped it. Its state follows when it has come to its end. */
  isStopped: boolean
  startedAt: string
  endedAt: string | null
  result: string | null
  /** What it could not find out. */
  missing: string[]
  problem: { code: string; message: string } | null
}

const WORKER = /^(.+)\/workers\/(\d+)$/s
/** The step that plans, and the number of the worker. Null: this is the step of no worker. */
export function workerIn(step: string): { plan: string; number: number } | null {
  const found = WORKER.exec(step)
  return found && { plan: found[1]!, number: Number(found[2]) }
}

const textsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [])

/** One plan of a run. `step`: the key of the step that plans. */
export class ToldPlan {
  readonly step: string
  plan: Plan = NO_PLAN
  readonly versions: ToldVersion[] = []
  /** By their numbers. */
  readonly workers = new Map<number, ToldWorker>()
  readonly words: Array<{ at: string; person: string; words: string }> = []
  /** Null: somebody works on it still. */
  ended: { at: string; stopped: StopOfPlan; complete: boolean; missing: string[] } | null = null

  constructor(step: string) {
    this.step = step
  }

  /** False: this event tells nothing of this plan. */
  take(event: PlanEvent, at: string): boolean {
    switch (event.type) {
      case 'plan.made': {
        if (event.step !== this.step) return false
        const { version, why = '', enough, missing = [], jobs = [] } = event
        this.versions.push({ version, at, why, enough, missing, jobs: jobs.length })
        this.plan = { ...nextPlan(this.plan, { why, enough, jobs }), version }
        return true
      }
      case 'job.asked': {
        const own = workerIn(event.step)
        if (own?.plan !== this.step) return false
        const { job, part = '', step } = event
        const place = this.placeOf(job, part)
        this.workers.set(own.number, { number: own.number, step, job, part, state: 'works', isStopped: false, startedAt: at, endedAt: null, result: null, missing: [], problem: null })
        this.plan = withOutcome(this.plan, place, { state: 'works', worker: own.number, result: null, missing: [], problem: null })
        return true
      }
      case 'job.stopped': {
        const worker = this.workerOf(event.step)
        if (worker) worker.isStopped = true
        return worker !== null
      }
      case 'step.finished': {
        const worker = this.workerOf(event.step)
        if (!worker) return false
        const output = (typeof event.output === 'object' && event.output !== null ? event.output : {}) as { result?: unknown; missing?: unknown }
        Object.assign(worker, {
          state: event.result === 'done' ? 'done' : event.result === 'canceled' ? 'stopped' : 'failed', endedAt: at, result: typeof output.result === 'string' ? output.result : null, missing: textsIn(output.missing),
          problem: event.problem ? { code: event.problem.code, message: event.problem.message ?? '' } : null,
        } satisfies Partial<ToldWorker>)
        const { number, state, result, missing, problem } = worker
        this.plan = { ...this.plan, jobs: this.plan.jobs.map((job) => (job.id !== worker.job ? job : { ...job, parts: job.parts.map((one) => (one.worker === number ? { ...one, state, result, missing, problem } : one)) })) }
        return true
      }
      case 'plan.told':
        if (event.step !== this.step) return false
        this.words.push({ at, person: event.person, words: event.words ?? '' })
        return true
      case 'plan.ended':
        if (event.step !== this.step) return false
        this.ended = { at, stopped: event.stopped, complete: event.complete, missing: event.missing ?? [] }
        return true
    }
  }

  private workerOf(step: string): ToldWorker | null {
    const at = workerIn(step)
    return at?.plan === this.step ? (this.workers.get(at.number) ?? null) : null
  }

  /** Which share of the plan a worker has begun. Whoever may not read the plan sees at least that there is such a job. */
  private placeOf(job: string, part: string): { job: string; index: number } {
    const shares = this.plan.jobs.find(({ id }) => id === job)?.parts ?? []
    const free = shares.findIndex((one) => one.part === part && one.state !== 'done' && one.state !== 'works')
    if (free >= 0) return { job, index: free }
    const share = { part, state: 'waits' as const, worker: null, result: null, missing: [], problem: null }
    const isKnown = this.plan.jobs.some(({ id }) => id === job)
    this.plan = { ...this.plan, jobs: isKnown ? this.plan.jobs.map((one) => (one.id === job ? { ...one, parts: [...one.parts, share] } : one)) : [...this.plan.jobs, { id: job, title: job, what: '', needs: [], tools: [], parts: [share], workers: 0, isOut: false }] }
    return { job, index: shares.length }
  }
}
