/**
 * The plan of a step `plan` (FLW-7, docs/agents/plans.md): which jobs there are, what each one needs from others, and what has become of them.
 * A model says the plan. Here is what a program holds it to: a plan is as free as it likes, and never larger than its step allows.
 */
import { startOf } from '../cut/index.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'

/** A job as the model says it. What it leaves out is not there. */
export interface SaidJob {
  id: string
  title: string
  /** What has to be done, for a worker who knows nothing of the other jobs. */
  what: string
  /** Shares of the job, each for a worker of its own. Without any, one worker does all of it. */
  parts?: string[]
  /** The jobs whose results its workers get. */
  needs?: string[]
  /** The tools that its workers may use, by the names that the model knows. */
  tools?: string[]
}

/** What the planner says: the first plan, or after a look at what has come of it. */
export interface SaidPlan {
  why: string
  jobs: SaidJob[]
  /** Of a look: nothing more has to be done, and what is there can be put together. */
  enough?: boolean
  /** Of a look with `enough`: what the goal asks for and nobody could find out. */
  missing?: string[]
}

export const PART_STATES = ['waits', 'works', 'done', 'failed', 'stopped'] as const
export type PartState = (typeof PART_STATES)[number]

/** One share of a job, which one worker does. */
export interface PlanPart {
  /** Which share. Empty: all of the job. */
  part: string
  state: PartState
  /** The number of its worker, counted through the whole step: `offer/workers/12` is the place of its work in the run. Null: nobody has begun. */
  worker: number | null
  result: string | null
  /** What the worker could not find out. */
  missing: string[]
  /** Why there is no result. */
  problem: { code: string; message: string } | null
}

export interface PlanJob {
  id: string
  title: string
  what: string
  needs: string[]
  tools: string[]
  parts: PlanPart[]
  /** The workers that have begun on it so far, those of its earlier attempts too. */
  workers: number
  /** The planner has taken it out before it was done. What was done of it stays. */
  isOut: boolean
}

export interface Plan {
  /** 0: there is none yet. */
  version: number
  jobs: PlanJob[]
  /** The highest number that was meant for a worker, whether it has begun or not. */
  last: number
}
export const NO_PLAN: Plan = { version: 0, jobs: [], last: 0 }

/** What a job has come to. `partly`: some of its shares are done, and nobody works on the others any more. */
export const JOB_STATES = ['waits', 'works', 'done', 'partly', 'failed', 'stopped', 'out'] as const
export type JobState = (typeof JOB_STATES)[number]

/** Why the planner was not asked again. */
export const STOPS_OF_PLAN = [
  /** It says that this is enough, or everything is done. */
  'enough',
  /** It has looked as often as the step allows, and something is missing. */
  'rounds',
  /** The budget has no room for another call of the workers or the planner. */
  'budget',
  'time',
  /** Its last answer was no plan. */
  'planner',
] as const
export type StopOfPlan = (typeof STOPS_OF_PLAN)[number]

/** The names of the fields, as the model has to write them. */
const ID = /^[a-z][a-z0-9-]{0,39}$/
export const PLAN_TEXTS = { title: 120, what: 4_000, part: 1_000, why: 1_000, missing: 500, result: 20_000 } as const

const isOver = ({ state }: PlanPart): boolean => state !== 'waits' && state !== 'works'
/** Nobody works on the job any more, and nobody will before the planner has looked. */
const isJobOver = ({ parts, isOut }: PlanJob): boolean => isOut || parts.every(isOver)
const isJobDone = ({ parts }: PlanJob): boolean => parts.length > 0 && parts.every(({ state }) => state === 'done')

export function stateOfJob({ parts, isOut }: PlanJob): JobState {
  const has = (state: PartState): boolean => parts.some((one) => one.state === state)
  if (has('works')) return 'works'
  if (!isOut && has('waits')) return has('done') || has('failed') || has('stopped') ? 'works' : 'waits'
  if (isOut) return has('done') ? 'partly' : 'out'
  if (parts.every(({ state }) => state === 'done')) return 'done'
  return has('done') ? 'partly' : has('failed') ? 'failed' : 'stopped'
}

/** The workers that were sent to work, and those that will be: one for each share, and one more for each new attempt. */
export const workersOf = ({ jobs }: Plan): number => jobs.reduce((sum, { workers, parts, isOut }) => sum + workers + (isOut ? 0 : parts.filter(({ state }) => state === 'waits').length), 0)

export interface PlanLimits {
  /** The most workers of all rounds, one for each share. */
  jobs: number
  /** The tools that a job may name. */
  tools: readonly string[]
}

/**
 * What is wrong with a plan, in words for the model that wrote it, or null. `plan`: the one before it. The first problem is enough, because each
 * answer is written as a whole.
 */
export function problemOfPlan(plan: Plan, said: SaidPlan, limits: PlanLimits): string | null {
  if (said.enough === true) return said.jobs.length === 0 ? null : 'You said "enough", and there are still jobs in your list. Leave the list empty, or say "enough": false.'
  if (said.jobs.length === 0) return plan.version === 0 ? 'The plan has no job. Write at least one: when the work cannot be shared out, that is one job for one worker.' : 'There is no new job, and you did not say that it is enough. Name what has to be done, or say "enough": true and leave the list empty.'
  const old = new Map(plan.jobs.map((job) => [job.id, job]))
  const ids = new Set<string>()
  for (const { id } of said.jobs) {
    if (!ID.test(id)) return `"${startOf(id, 60)}" cannot be the id of a job. Write a short name in small letters, with digits and hyphens: "prices-of-lines".`
    if (ids.has(id)) return `Two jobs have the id "${id}". Each needs one of its own.`
    ids.add(id)
  }
  for (const { id, title, what, needs = [], tools = [], parts = [] } of said.jobs) {
    if (title.trim() === '' || what.trim() === '') return `The job "${id}" says nothing of what has to be done. Fill in "title" and "what".`
    const unknown = tools.find((name) => !limits.tools.includes(name))
    if (unknown !== undefined) return `The job "${id}" names the tool "${startOf(unknown, 80)}", which workers do not have. ${limits.tools.length === 0 ? 'They have no tools here.' : `They have: ${limits.tools.join(', ')}.`}`
    if (new Set(parts.map((part) => part.trim())).size < parts.length) return `Two shares of the job "${id}" are the same. Each goes to a worker of its own, so say what is different.`
    for (const need of needs) {
      if (need === id) return `The job "${id}" needs itself.`
      if (ids.has(need)) continue
      const before = old.get(need)
      if (!before) return `The job "${id}" needs "${startOf(need, 60)}", and there is no such job in the plan.`
      if (!isJobDone(before)) return `The job "${id}" needs "${need}", which is not done, and it is not in your list any more. Put it in again, or let "${id}" go without it.`
    }
  }
  const circle = circleIn(said.jobs)
  if (circle) return `These jobs wait for each other, so none of them could ever begin: ${circle.map((id) => `"${id}"`).join(' needs ')}.`
  const next = nextPlan(plan, said)
  const all = workersOf(next)
  if (all <= limits.jobs) return null
  const spent = next.jobs.reduce((sum, { workers }) => sum + workers, 0)
  return `This plan sends ${all} workers in all${spent > 0 ? `, ${spent} of them before now` : ''}, and at most ${limits.jobs} are allowed. Give several things to one worker, so that ${Math.max(0, limits.jobs - spent)} ${limits.jobs - spent === 1 ? 'is' : 'are'} enough.`
}

/** The first jobs that wait for each other, and at the end the first of them once more. Null: there are none. */
function circleIn(jobs: readonly SaidJob[]): string[] | null {
  const needs = new Map(jobs.map((job) => [job.id, job.needs ?? []]))
  const known = new Set<string>()
  const look = (id: string, way: string[]): string[] | null => {
    const at = way.indexOf(id)
    if (at >= 0) return [...way.slice(at), id]
    if (known.has(id)) return null
    known.add(id)
    for (const need of needs.get(id) ?? []) {
      const found = look(need, [...way, id])
      if (found) return found
    }
    return null
  }
  for (const { id } of jobs) {
    const found = look(id, [])
    if (found) return found
  }
  return null
}

const newPart = (part: string): PlanPart => ({ part, state: 'waits', worker: null, result: null, missing: [], problem: null })

/**
 * The plan after the planner has said something. What is done stays done and is never done again, whatever the planner says: a share of a job
 * with the same words keeps its result. A job that is not in the list any more is taken out, and one that failed is tried again when it is.
 */
export function nextPlan(plan: Plan, said: SaidPlan): Plan {
  if (said.enough === true) return { ...plan, version: plan.version + 1, jobs: plan.jobs.map((job) => (isJobOver(job) ? job : { ...job, isOut: true })) }
  const wanted = new Map(said.jobs.map((job) => [job.id, job]))
  const kept = plan.jobs.map((job): PlanJob => {
    const now = wanted.get(job.id)
    if (!now) return isJobDone(job) ? job : { ...job, isOut: true }
    if (isJobDone(job) && sharesOf(now).every((part) => job.parts.some((one) => one.part === part))) return job
    const done = job.parts.filter(({ state }) => state === 'done')
    const parts = sharesOf(now).filter((part) => !done.some((one) => one.part === part)).map(newPart)
    return { ...job, ...fieldsOf(now), parts: [...done, ...parts], isOut: false }
  })
  const known = new Set(plan.jobs.map(({ id }) => id))
  return { ...plan, version: plan.version + 1, jobs: [...kept, ...said.jobs.filter(({ id }) => !known.has(id)).map((job): PlanJob => ({ id: job.id, ...fieldsOf(job), parts: sharesOf(job).map(newPart), workers: 0, isOut: false }))] }
}
const sharesOf = ({ parts = [] }: SaidJob): string[] => (parts.length === 0 ? [''] : parts.map((part) => part.trim()))
const fieldsOf = ({ title, what, needs = [], tools = [] }: SaidJob): Pick<PlanJob, 'title' | 'what' | 'needs' | 'tools'> => ({ title: title.trim(), what: what.trim(), needs: [...new Set(needs)], tools: [...new Set(tools)] })

/** One share that a worker does in this round: its place in the plan, and the number of its worker. */
export interface Assigned { job: string; index: number; worker: number }

/** Everybody who works in this round, with numbers that are the same after a restart. */
export function assignedIn({ jobs, last }: Plan): Assigned[] {
  const open = jobs.flatMap(({ id, parts, isOut }) => (isOut ? [] : parts.flatMap(({ state }, index) => (state === 'waits' ? [{ job: id, index }] : []))))
  return open.map((one, index) => ({ ...one, worker: last + index + 1 }))
}

/** What came of the work of one share. Null in `worker`: nobody has begun, and it waits as before. */
export type Outcome = Pick<PlanPart, 'state' | 'worker' | 'result' | 'missing' | 'problem'>

/** The plan with what came of one share. */
export function withOutcome(plan: Plan, { job, index }: Pick<Assigned, 'job' | 'index'>, outcome: Outcome): Plan {
  return {
    ...plan,
    jobs: plan.jobs.map((one) => (one.id !== job ? one : { ...one, workers: one.workers + (outcome.worker === null ? 0 : 1), parts: one.parts.map((part, at) => (at === index ? { ...part, ...outcome } : part)) })),
  }
}

/** The plan after all of a round have come to their end. */
export const afterRoundOf = (plan: Plan, assigned: readonly Assigned[]): Plan => ({ ...plan, last: plan.last + assigned.length })

/** The plan for one more try, when a person lets a step go on that has failed: what failed is done again, and what a person has stopped is not. */
export const againFrom = (plan: Plan): Plan => ({ ...plan, jobs: plan.jobs.map((job) => (job.isOut ? job : { ...job, parts: job.parts.map((part) => (part.state === 'failed' ? { ...newPart(part.part) } : part)) })) })

/**
 * Whether a job can begin: null means yes, and a text says why not. All that it needs has to be done, or the planner would have to do it over
 * once the rest is there. When nobody looks at the plan any more, it begins with what there is.
 */
export function whyNotYet({ jobs }: Plan, id: string, isLast: boolean): string | null {
  const job = jobs.find((one) => one.id === id)!
  for (const need of job.needs) {
    const before = jobs.find((one) => one.id === need)
    if (!before || isJobDone(before)) continue
    if (!isLast || !before.parts.some(({ state }) => state === 'done')) return `It needs "${before.title}", which has no whole result.`
  }
  return null
}

/** What came of the jobs, each with its shares, for whoever goes on with it. `of`: only these jobs. */
export interface GivenResult { title: string; part?: string; result: string }
export const resultsOf = ({ jobs }: Plan, of?: readonly string[]): GivenResult[] =>
  jobs.filter(({ id }) => of === undefined || of.includes(id)).flatMap(({ title, parts }) => parts.flatMap(({ part, result }) => (result === null ? [] : [{ title, ...(part !== '' && { part }), result }])))

/** What is missing, in one line each: what a worker did not find out, and what nobody has done. */
export function missingIn({ jobs }: Plan, of?: readonly string[]): string[] {
  return jobs.filter(({ id }) => of === undefined || of.includes(id)).flatMap(({ title, parts, isOut }) =>
    parts.flatMap(({ part, state, missing, problem }) => {
      const name = part === '' ? title : `${title} (${part})`
      if (state === 'done') return missing.map((one) => `${name}: ${one}`)
      // the planner took it out without anybody having begun: it is not missed
      if (isOut && state === 'waits') return []
      return [`${name}: ${problem ? problem.message : state === 'stopped' ? 'A person has stopped it.' : 'Nobody has done it.'}`]
    }),
  )
}

/** Everything that has to be done is done. What the workers could not find out counts too. */
export const isWhole = (plan: Plan): boolean => plan.version > 0 && missingIn(plan).length === 0

export const LIMITS_OF_PLAN = { workers: PACKAGE_LIMITS.planWorkers, jobs: PACKAGE_LIMITS.plannedJobs, rounds: PACKAGE_LIMITS.planRounds } as const
