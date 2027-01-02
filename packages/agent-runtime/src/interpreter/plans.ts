/**
 * The step `plan` (FLW-7, docs/agents/plans.md): an agent writes a list of jobs, workers do them side by side, the agent looks at what has come of
 * them and may change its plan, and at the end it puts everything together. The plan is as free as a model likes. What holds it is here: the
 * tools, the number of workers, the budget and the time of the step, and every call of a worker goes the way of every other agent.
 *
 * A worker is one branch of the run with a key of its own, which counts through the whole step: what is done keeps its result after a restart, and
 * nobody does it again.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { PlanStep } from '@nexgile/agent-spec/schema'
import { formDetails, formShape, USUAL_PLANS } from '@nexgile/agent-spec/schema'
import {
  afterRoundOf, againFrom, type Assigned, assignedIn, isWhole, missingIn, NO_PLAN, nextPlan, type Outcome, type Plan, PLAN_FORM, type PlanAnswer, problemOfPlan, type SaidPlan, stateOfJob, type StopOfPlan, whyNotYet, withOutcome, workersOf,
} from '@nexgile/agent-spec/plans'
import { type AgentStepRequest, type AgentStepResult, fitsBefore, memoryProblem, proposeAfter, type ReadThing, runAgentStep, type SharedBudget, type StepLimits, type StepPart, TO_REPAIR, type ToRepair } from '../agent-step/index.ts'
import { isUsedUp } from '../agent-step/budget.ts'
import { SameQuestions } from '../agent-step/same-questions.ts'
import { type Actor, type Json, type JsonObject, type Question, questionSignal, recordedProblem, type RunEvent } from '../contracts/index.ts'
import { answerUntil } from '../work-time/index.ts'
import { planForPerson, type PlanWords, READ_OF_WHOLE, toLook, toPlan, toWhole, toWork } from '../plans/words.ts'
import { budgetOfWork, forWork, lastOf, limitsWithin, plannerOf, toolsFor, workerOf } from '../plans/requests.ts'
import { Listener } from '../plans/talk.ts'
import { isDown } from '../store/index.ts'
import { withDeeds } from './deeds.ts'
import { agentRequest, askedByRules, type AskedByRules, later, mustFit } from './attempts.ts'
import { budgetsOver, sharedBudgets } from './budgets.ts'
import { lengthOf } from './checked.ts'
import { StepProblem } from './problems.ts'
import { type Done, hasActed, OVERDUE, type Overdue, type Work } from './work.ts'
import type { WorkflowRun } from './workflow-run.ts'

type DoneByAgent = Extract<AgentStepResult, { kind: 'done' }>
type FailedAgent = Extract<AgentStepResult, { kind: 'failed' }>

export async function plan(run: WorkflowRun, work: Work<PlanStep>): Promise<Done> {
  const { step } = work
  const { ctx, checked: { pkg } } = run
  const takes = pkg.agents[step.agent]!.input
  const input = run.input(work, takes)
  const begun = await run.first(work, input, async () => {
    await mustFit(run, input, takes, `the agent "${step.agent}"`)
    const problem = memoryProblem(pkg, step.agent, (input as Extract<typeof input, { value: unknown }>).value)
    if (problem) throw new StepProblem('input', problem)
    return { retries: ctx.retries, waitsForRepair: [...TO_REPAIR], ...(await askedByRules(run, (input as Extract<typeof input, { value: unknown }>).value)) }
  })
  if (begun === null) return OVERDUE
  return new PlannedWork(run, work, input as { value: JsonObject; rests: readonly string[] }, begun.value).done()
}

const LEAST_MS = 1000

/** How the work of one round went. `full`: the first limit of the step that was reached. */
interface Round { overdue: boolean; unknown: FailedAgent | null; full: 'budget' | 'time' | null }

class PlannedWork {
  private plan: Plan = NO_PLAN
  /** Why it is as it is now. */
  private why = ''
  /** How many plans were made in all, and how many may be. */
  private made = 0
  private rounds: number
  /** Time at work, without that for which somebody was waited for. */
  private usedMs = 0
  /** The last words of a person that the planner has read. */
  private heard = 0
  /** How often a person had let the run go on when this was last asked. */
  private retries: number
  /** What the workers have read, in the order of their numbers. */
  private readonly rests: Set<string>
  private readonly things: ReadThing[] = []
  private readonly own: SharedBudget
  private readonly ofCase: readonly SharedBudget[]
  private readonly ofWork: readonly SharedBudget[]
  private readonly listener: Listener
  private readonly sameQuestions: SameQuestions
  private readonly tools: ReturnType<typeof toolsFor>
  private readonly words: PlanWords
  private readonly lead: Actor
  /** The names of the durable steps that can come more than once. */
  private readonly times = new Map<string, number>()

  constructor(
    private readonly run: WorkflowRun,
    private readonly work: Work<PlanStep>,
    private readonly input: { value: JsonObject; rests: readonly string[] },
    private readonly begun: { retries: number; waitsForRepair: ToRepair[] } & AskedByRules,
  ) {
    const { ctx, services, scope, start, checked: { pkg } } = run
    const { step, name } = work
    this.rounds = step.rounds ?? USUAL_PLANS
    this.retries = begun.retries
    this.rests = new Set(input.rests)
    this.own = { runId: scope.runId, key: `${name.key}@step-${ctx.retries}`, owner: `The step "${step.id}"`, ...services.agents.budgetOf(step.budget) }
    this.ofCase = sharedBudgets(budgetsOver(start, pkg, ctx.retries), pkg, services.agents)
    this.ofWork = [budgetOfWork(this.own, `${name.key}@work-${ctx.retries}`, `The work of the step "${step.id}"`), this.own, ...this.ofCase]
    this.listener = new Listener(services.plans, scope, name.key, services.clock, isDown)
    this.sameQuestions = new SameQuestions(ctx, name.key)
    this.tools = toolsFor(this.request(name.key, []), step.tools ?? null)
    this.words = { goal: step.goal, tools: this.tools, most: step.max, atOnce: step.at_once }
    this.lead = { kind: 'agent', id: step.agent }
  }

  async done(): Promise<Done> {
    const first = (await this.mayBegin()) ?? (await this.firstPlan())
    if (first) return first
    for (;;) {
      const round = await this.round()
      if (round.overdue) return OVERDUE
      if (round.unknown) {
        // what an action has done nobody knows. A person looks before anybody goes on, and then what has failed is done once more
        await this.untilLetGo('looked-for', round.unknown.code, `${round.unknown.message} (attempt ${round.unknown.attemptId})`)
        this.plan = againFrom(this.plan)
        continue
      }
      const told = await this.hear()
      let stop: StopOfPlan | null = round.full ?? (told.length > 0 || this.made < this.rounds ? null : isWhole(this.plan) ? 'enough' : 'rounds')
      if (stop === null) {
        const looked = await this.look(told)
        if (looked === 'overdue') return OVERDUE
        if (looked === null) continue
        stop = looked
      }
      if (!this.plan.jobs.some(({ parts }) => parts.some(({ state }) => state === 'done'))) {
        await this.untilLetGo('nothing-done', 'nothing_done', this.whyNothing(stop))
        this.plan = againFrom(this.plan)
        this.rounds = Math.max(this.rounds, this.made + 1)
        continue
      }
      if (await this.ends(stop)) return this.whole(stop)
    }
  }

  /** What came in has to say something and to belong to the topics of the agent (GRD-5), before anybody makes a plan for it. */
  private async mayBegin(): Promise<Overdue | null> {
    for (let { fitRules } = this.begun; fitRules; ) {
      const fits = await fitsBefore({ ...this.request(this.nth('before'), [...this.rests], fitRules), budgets: this.ofWork }, this.services)
      if (fits.kind === 'goes') {
        this.onlyPart = fits.only
        return null
      }
      if (fits.code === 'overdue') return OVERDUE
      await this.untilLetGo('not-begun', fits.code, fits.message)
      fitRules = (await this.run.durable(this.nth('asks', '@'), () => askedByRules(this.run))).fitRules
    }
    return null
  }
  /** Only this part of the text is for the agent. Null: all of it. */
  private onlyPart: AgentStepRequest['onlyPart'] | null = null

  // --- The plan ---------------------------------------------------------------------------------------------------------------------------

  /** The first plan, and the word of a person on it when the package wants one. */
  private async firstPlan(): Promise<Overdue | null> {
    let told: string[] = []
    for (;;) {
      const before = this.plan.version === 0 ? null : this.plan
      const result = await this.askPlanner(toPlan(this.words, told, before), true)
      if (result.kind === 'failed') {
        if (result.code === 'overdue') return OVERDUE
        await this.untilLetGo('no-plan', result.code, result.message)
        continue
      }
      await this.takes(result.output as unknown as SaidPlan)
      const { approval } = this.work.step
      if (!approval) break
      const answer = await this.askPerson(approval)
      if (answer === 'overdue') return OVERDUE
      if (answer === null) break
      told = [answer]
    }
    this.made = 1
    return null
  }

  /** The planner looks at what has come of the plan. Null: there is another one now, and the work goes on. */
  private async look(told: readonly string[]): Promise<StopOfPlan | 'overdue' | null> {
    const looksLeft = Math.max(0, this.rounds - this.made - 1)
    const spent = this.plan.jobs.reduce((sum, { workers }) => sum + workers, 0)
    const result = await this.askPlanner(toLook(this.words, this.plan, { told, looksLeft, workersLeft: Math.max(0, this.work.step.max - spent) }), false)
    if (result.kind === 'failed') {
      if (result.code === 'overdue') return 'overdue'
      return this.run.durable(this.nth('no-look', '@'), async () => (isUsedUp(result, this.ofWork) ? 'budget' : this.leftOfWork() <= 0 ? 'time' : 'planner'))
    }
    const said = result.output as unknown as SaidPlan
    this.made++
    this.missing = said.missing ?? []
    await this.takes(said)
    return said.enough === true ? 'enough' : null
  }
  /** What the goal asks for and nobody could find out, as the planner has said it last. */
  private missing: string[] = []

  private async askPlanner(part: StepPart, isFirst: boolean): Promise<AgentStepResult> {
    const { plan } = this
    const names = this.tools.map(({ name }) => name)
    const request = this.request(this.nth('plan'), [...this.rests])
    const result = await runAgentStep(
      {
        ...plannerOf(request, { part, isFirst, hasTools: names.length > 0, accepts: (answer) => problemOfPlan(plan, answer as unknown as SaidPlan, { jobs: this.work.step.max, tools: names }), limits: this.limits(request, {}, this.leftOfWork()) }),
        budgets: this.ofWork,
      },
      this.services,
    )
    this.usedMs += result.use.activeMs
    // it has read files and prompts, and what it has seen stands in its jobs
    for (const id of result.observationIds) this.rests.add(id)
    return result
  }

  /** There is another plan, and the record says which one and why. */
  private async takes(said: SaidPlan): Promise<void> {
    const before = this.plan
    this.plan = nextPlan(before, said)
    this.why = said.why
    const { name } = this.work
    const { version, jobs } = this.plan
    const open = said.enough === true ? [] : jobs.filter((job) => !job.isOut && job.parts.some(({ state }) => state === 'waits'))
    const event: RunEvent = {
      type: 'plan.made', v: 1, step: name.key, version, why: said.why, enough: said.enough === true, missing: said.missing ?? [],
      jobs: open.map(({ id, title, what, parts, needs, tools }) => ({ id, title, what, parts: parts.flatMap(({ part, state }) => (state === 'waits' && part !== '' ? [part] : [])), needs, tools })),
    }
    await this.write(`${name.key}@plan-${version}`, this.lead, `plan.made:${name.key}:${version}`, event)
  }

  /** What a person says to the plan before anybody begins. Null: begin with it. A text: it has to be another one, with these words. */
  private async askPerson({ to, stand_in, deadline, give_up, clock }: NonNullable<PlanStep['approval']>): Promise<'overdue' | string | null> {
    const { run, work } = this
    const { ctx, services, scope } = run
    const { step, name, frame } = work
    const deadlineMs = lengthOf(deadline)
    const endMs = give_up === undefined ? 2 * deadlineMs : lengthOf(give_up)
    const text = planForPerson(step.goal, this.plan, this.why, { most: step.max, atOnce: step.at_once, titleOf: (tool) => this.titleOf(tool) })
    for (;;) {
      const key = this.nth('look')
      const asked = await run.begin(work, key, async () => {
        const { questionId } = await services.questions.ask({
          scope, requestKey: key, title: step.title, text, form: formShape(PLAN_FORM) as unknown as JsonObject, details: formDetails(PLAN_FORM),
          people: { role: to, standInRole: stand_in ?? null, ...answerUntil(services.questions, scope.areaId, services.clock.now(), { deadlineMs, endMs, ...(clock !== undefined && { clock }) }) },
        })
        await services.journal.stepWaits(scope, name)
        return { questionId, retries: ctx.retries }
      })
      if (asked === null) return 'overdue'
      const signal = await ctx.waitFor(questionSignal(asked.value.questionId), frame.deadline ? { until: frame.deadline } : {})
      if (signal.kind === 'deadline') return 'overdue'
      const { state, answer, isLookedAt } = signal.value as unknown as Pick<Question, 'state' | 'answer' | 'isLookedAt'>
      const said = await run.lastOrAnew(asked.value.retries, this.endOf(key), async (stopped) => {
        if (state !== 'answered') throw new StepProblem('no_answer', 'Nobody looked at the plan in time, so nothing was begun.')
        const { answer: is, words = '' } = (isLookedAt ? answer : await run.looked(work, 'input', answer, stopped)) as { answer: PlanAnswer; words?: string | null }
        if (is === 'stop') throw new StepProblem('plan_refused', `A person does not want this work to be done.${words ? ` They wrote: ${words}` : ''}`)
        await services.journal.stepWorks(scope, name)
        return { is, words: words ?? '' }
      })
      // it had failed with this answer, and a person lets the step go again: people are asked once more
      if (said !== null) return said.is === 'start' ? null : said.words
    }
  }

  // --- The workers ------------------------------------------------------------------------------------------------------------------------

  /** All that can be done of the plan now is done, side by side. */
  private async round(): Promise<Round> {
    const { run, work: { step } } = this
    const { ctx } = run
    const isLast = this.made >= this.rounds
    const assigned = assignedIn(this.plan)
    const round: Round = { overdue: false, unknown: null, full: null }
    if (assigned.length === 0) return round
    /**
     * When each worker was through, counted from the beginning of the round in time that was worked: whoever waits for a person, and a program that
     * is away, take nothing from the time of the step.
     */
    const through: number[] = assigned.map(() => 0)
    const jobs = new Map(this.plan.jobs.map((job) => [job.id, job]))
    /** By the job: how many of its workers are not through yet, and who waits for them. */
    const open = new Map<string, { left: number; gate: PromiseWithResolvers<void> }>()
    for (const { job } of assigned) {
      const one = open.get(job) ?? { left: 0, gate: Promise.withResolvers<void>() }
      one.gate.promise.catch(() => {})
      one.left++
      open.set(job, one)
    }
    const places = new Places(step.at_once)
    const results: Array<AgentStepResult | null> = assigned.map(() => null)
    const does = async (one: Assigned, index: number): Promise<void> => {
      const job = jobs.get(one.job)!
      await Promise.all(job.needs.map((id) => open.get(id)?.gate.promise))
      const why = whyNotYet(this.plan, job.id, isLast)
      if (why !== null) {
        this.plan = withOutcome(this.plan, one, { state: 'waits', worker: null, result: null, missing: [], problem: { code: 'not_begun', message: why } })
        return
      }
      const place = await places.take()
      const needed = assigned.flatMap((other, at) => (job.needs.includes(other.job) ? [at] : []))
      const from = Math.max(place.since, ...needed.map((at) => through[at]!))
      through[index] = from
      try {
        const key = `${this.work.name.key}/workers/${one.worker}`
        const go = await this.begins(key, one, () => round.full, () => this.leftOfWork(this.usedMs + from))
        if (go === 'overdue') {
          round.overdue = true
          return
        }
        if ('not' in go) {
          if (go.not !== 'told') round.full ??= go.not
          return
        }
        // it works with what those have found out whose results it gets, so what they have read counts for it too
        const before = needed.flatMap((at) => results[at]?.observationIds ?? [])
        const result = await this.doJob(key, one, [...this.rests, ...before], go.leftMs)
        results[index] = result
        through[index] = from + result.use.activeMs
        if (result.kind === 'failed') {
          if (result.code === 'overdue') round.overdue = true
          if (result.attemptId !== null) round.unknown ??= result
          if (isUsedUp(result, this.ofWork)) round.full ??= 'budget'
        }
        this.plan = withOutcome(this.plan, one, outcomeOf(one.worker, result))
      } finally {
        place.free(through[index]!)
      }
    }
    await ctx.all(
      assigned.map((one, index) => async () => {
        const { gate } = open.get(one.job)!
        try {
          await does(one, index)
          if (--open.get(one.job)!.left === 0) gate.resolve()
        } catch (error) {
          // The run was canceled, or the engine gave up: nobody waits for this job any more
          for (const other of open.values()) other.gate.reject(error)
          places.close(error)
          throw error
        }
      }),
      { atOnce: assigned.length },
    )
    this.plan = afterRoundOf(this.plan, assigned)
    // one after the other in the order of their numbers, so that the next model hears the same after a restart
    for (const result of results) {
      if (!result) continue
      for (const id of result.observationIds) this.rests.add(id)
      this.things.push(...result.things)
      if (result.receipts.length > 0 || (result.kind === 'failed' && result.attemptId !== null)) hasActed(step.id, this.work.frame.stretch)
    }
    // kept, because after a restart another one may get a free place first, and then the time would be another one
    const kept = await run.durable(this.nth('full', '@'), async () => {
      const usedMs = this.usedMs + Math.max(0, ...through)
      return { usedMs, full: round.full ?? (this.leftOfWork(usedMs) <= 0 ? ('time' as const) : null) }
    })
    this.usedMs = kept.usedMs
    round.full = kept.full
    return round
  }

  /**
   * One worker begins, or nobody does any more: the budget or the time is used up, or a person has said something that the planner has to hear
   * first. A stop of the run or of the agent holds it back here, and after a restart it begins where it was.
   */
  private async begins(key: string, { job, index }: Assigned, isFull: () => 'budget' | 'time' | null, leftMs: () => number): Promise<'overdue' | { not: 'budget' | 'time' | 'told' } | { leftMs: number }> {
    const { run, work } = this
    const { services: { record }, scope } = run
    const { parts, tools } = this.plan.jobs.find(({ id }) => id === job)!
    const begun = await run.begin(work, `${key}@asked`, async (): Promise<{ not: 'budget' | 'time' | 'told' } | { leftMs: number }> => {
      await this.listener.look()
      const full = isFull()
      if (full) return { not: full }
      if (this.listener.wordsAfter(this.heard).length > 0) return { not: 'told' }
      const left = Math.floor(Math.min(leftMs(), Number.MAX_SAFE_INTEGER))
      if (left <= 0) return { not: 'time' }
      const event: RunEvent = { type: 'job.asked', v: 1, step: key, plan: work.name.key, version: this.plan.version, job, part: parts[index]!.part, tools: tools.map((tool) => this.refOf(tool)) }
      await record.append({ scope, eventKey: `job.asked:${key}`, actor: this.lead, event })
      return { leftMs: left }
    }, undefined, key)
    return begun === null ? 'overdue' : begun.value
  }

  private async doJob(key: string, { job: id, index }: Assigned, rests: readonly string[], leftMs: number): Promise<AgentStepResult> {
    const { run, work: { step } } = this
    const { start, scope, services: { agents, record } } = run
    const job = this.plan.jobs.find((one) => one.id === id)!
    const request = await withDeeds(run, this.work, this.request(key, [...new Set(rests)]))
    const { model, max_model_calls, timeout, budget } = step.worker ?? {}
    const limits = this.limits(request, { budget: budget && agents.budgetOf(budget), modelCalls: max_model_calls, activeMs: timeout === undefined ? undefined : lengthOf(timeout) }, leftMs)
    const result = await runAgentStep(
      {
        ...workerOf(request, { part: toWork(this.plan, job, job.parts[index]!.part), tools: new Set(job.tools), model: start.trial?.model ?? model ?? request.agent.model, ends: this.listener.endsOf(key), limits }),
        budgets: this.ofWork, sameQuestions: this.sameQuestions,
      },
      this.services,
    )
    // One that was stopped while it waited for a person ends with the words that nobody has answered. Whoever has stopped it knows better
    const isStopped = await run.durable(`${key}@end`, async () => {
      const ends = this.listener.endsOf(key)
      if (result.kind === 'failed' && result.attemptId === null) await ends.look()
      const isStopped = result.kind === 'failed' && result.attemptId === null && ends.signal.aborted
      const event: RunEvent = {
        type: 'step.finished', v: 2, step: key, observationIds: result.observationIds,
        ...(result.kind === 'done' ? { result: 'done', output: result.output, problem: null } : { result: isStopped ? 'canceled' : 'failed', output: null, problem: recordedProblem(problemOf(isStopped ? { ...result, code: 'not_wanted' } : result)) }),
      }
      await record.append({ scope, eventKey: `step.finished:${key}`, actor: this.lead, event })
      return isStopped
    })
    return result.kind === 'failed' && isStopped ? { ...result, code: 'not_wanted' } : result
  }

  // --- The end ----------------------------------------------------------------------------------------------------------------------------

  /** Nobody works on the plan any more. False: a person has said something meanwhile, and the planner has to hear it. */
  private async ends(stopped: StopOfPlan): Promise<boolean> {
    const { run: { services: { plans, record }, scope }, work: { name, step } } = this
    const missing = this.allMissing(stopped)
    const event = { type: 'plan.ended', v: 1, step: name.key, version: this.plan.version, stopped, complete: missing.length === 0, missing } as const satisfies RunEvent
    return this.run.durable(this.nth('ended', '@'), async () => {
      if (plans) return plans.end(scope, { agent: step.agent, after: this.heard, event })
      await record.append({ scope, eventKey: `plan.ended:${name.key}`, actor: this.lead, event })
      return true
    })
  }

  private allMissing(stopped: StopOfPlan): string[] {
    return [...new Set([...this.missing, ...missingIn(this.plan), ...(stopped === 'planner' ? ['Nobody has looked whether this is enough: the last look at the plan has failed.'] : [])])].map((line) => startOf(line, 2_000)).slice(0, 1_000)
  }

  /** Puts together what is there. When that fails, a person can let it go again, and no worker does anything twice. */
  private async whole(stopped: StopOfPlan): Promise<Done> {
    const { run, work } = this
    const { step } = work
    const all = this.allMissing(stopped)
    const budgets = [this.own, ...this.ofCase]
    for (let size = 0; ; ) {
      const { part, missing } = toWhole(step.goal, this.plan, all, READ_OF_WHOLE[size]!)
      const request = await withDeeds(this.run, this.work, this.request(this.nth('together'), [...this.rests]))
      const leftMs = step.timeout === undefined ? Infinity : lengthOf(step.timeout) - this.usedMs
      const asked: AgentStepRequest = { ...lastOf(request, { part, things: this.things, limits: this.limits(request, {}, leftMs) }), budgets }
      const result = await runAgentStep(asked, this.services)
      run.hasWritten(result)
      this.usedMs += result.use.activeMs
      if (result.kind === 'failed' && result.code === 'overdue') return OVERDUE
      // nobody was asked, because what is left of the budget has no room for so long a text: with a shorter one there is still an answer
      const isTooLong = result.kind === 'failed' && result.use.modelCalls === 0 && isUsedUp(result, budgets)
      if (isTooLong && size + 1 < READ_OF_WHOLE.length) {
        size++
        continue
      }
      const seen = this.retries
      const kept = await run.durable(this.endOf(request.key), async () => {
        if (result.kind === 'done') return run.writeDone(work, this.outputOf(result, stopped, missing), [...new Set([...this.rests, ...result.observationIds])])
        if (run.ctx.retries > seen) return { again: true, retries: run.ctx.retries }
        throw new StepProblem(result.code, `Everything in the plan is over, and putting it together has failed. ${result.message}`)
      })
      if ('output' in kept) {
        await proposeAfter(asked, result, this.services)
        return { kind: 'done', ...kept }
      }
      this.retries = kept.retries
      this.usedMs = 0
      size = 0
    }
  }

  private outputOf({ output }: DoneByAgent, stopped: StopOfPlan, missing: string[]): Json {
    return {
      result: output, complete: missing.length === 0, missing, stopped, rounds: this.made,
      jobs: this.plan.jobs.map((job) => ({ id: job.id, title: job.title, state: stateOfJob(job), workers: job.workers })),
    }
  }

  private whyNothing(stopped: StopOfPlan): string {
    const why = missingIn(this.plan)
    const says = stopped === 'budget' ? 'The budget of the step was used up before one was through. ' : stopped === 'time' ? 'The time of the step was over before one was through. ' : ''
    return `No worker has brought a result, so there is nothing to put together. ${says}${why.slice(0, 3).join(' ')}${why.length > 3 ? ` And ${why.length - 3} more.` : ''}`.trim()
  }

  // --- What all of them use ---------------------------------------------------------------------------------------------------------------

  private get services() {
    return { ...this.run.services, ctx: this.run.ctx }
  }

  /** The request of the agent of the step, with all that its file says. `key`: the place of this part in the run. */
  private request(key: string, rests: readonly string[], fitRules: AskedByRules['fitRules'] = null): AgentStepRequest {
    const { run, work: { step, frame }, begun } = this
    const waitsForModel = run.start.waitsForModels === true && !run.checked.answersFailureOf(step)
    // the text was looked at once, before the first plan
    return { ...agentRequest(run, step, key, this.input.value, rests, { ...begun, fitRules }), ...(this.onlyPart && { onlyPart: this.onlyPart }), until: frame.deadline, allowed: [...run.allowed], waitsForModel, waitsForRepair: waitsForModel ? begun.waitsForRepair : [] }
  }

  private limits({ agent }: AgentStepRequest, own: Parameters<typeof limitsWithin>[1], leftMs: number): StepLimits {
    return limitsWithin(agent.limits, own, leftMs)
  }
  private leftOfWork(usedMs = this.usedMs): number {
    const { timeout } = this.work.step
    if (timeout === undefined) return Infinity
    const allMs = forWork(lengthOf(timeout))
    const leftMs = allMs - usedMs
    // in the last moment nobody comes to an answer any more
    return leftMs <= Math.min(LEAST_MS, allMs / 20) ? 0 : leftMs
  }

  /** What people have said since the planner has listened the last time. */
  private async hear(): Promise<string[]> {
    const kept = await this.run.durable(this.nth('heard', '@'), async () => {
      await this.listener.look()
      return this.listener.wordsAfter(this.heard)
    })
    this.heard = kept.at(-1)?.number ?? this.heard
    return kept.map(({ words }) => words)
  }

  /** The step fails here. When a person lets it go on, this comes back, and the work goes on from what is there. */
  private async untilLetGo(what: string, code: string, message: string): Promise<void> {
    const seen = this.retries
    this.retries = await this.run.durable(this.nth(what, '@'), async () => {
      if (this.run.ctx.retries > seen) return this.run.ctx.retries
      throw new StepProblem(code, message)
    })
    // as each step that is let go again, it has its time once more
    this.usedMs = 0
  }

  private async write(key: string, actor: Actor, eventKey: string, event: RunEvent): Promise<void> {
    const { services: { record }, scope } = this.run
    await this.run.durable(key, async () => {
      await record.append({ scope, eventKey, actor, event })
      return null
    })
  }

  /** `offer/plan-2`: the next name of this kind. */
  private nth(what: string, sign = '/'): string {
    const number = (this.times.get(what) ?? 0) + 1
    this.times.set(what, number)
    return `${this.work.name.key}${sign}${what}-${number}`
  }

  /** `offer@plan-2-end`: a run that fails here has failed at the step itself, and there a person lets it go on. */
  private endOf(key: string): string {
    return `${this.work.name.key}@${key.slice(this.work.name.key.length + 1)}-end`
  }

  private refOf(tool: string): string {
    return this.tools.find(({ name }) => name === tool)?.ref ?? tool
  }
  private titleOf(tool: string): string {
    const { pkg } = this.run.checked
    const [kind, id] = this.refOf(tool).split(':') as [string, string]
    return (kind === 'read' ? pkg.reads[id] : kind === 'action' ? pkg.actions[id] : pkg.rules[id])?.title ?? tool
  }
}

/** What came of the work of one worker, for the plan. */
function outcomeOf(worker: number, result: AgentStepResult): Outcome {
  if (result.kind === 'done') {
    const { result: text, missing = [] } = result.output as { result: string; missing?: string[] }
    return { state: 'done', worker, result: text, missing, problem: null }
  }
  if (result.code === 'not_wanted') return { state: 'stopped', worker, result: null, missing: [], problem: null }
  return { state: 'failed', worker, result: null, missing: [], problem: problemOf(result) }
}

/** Why a worker has no result. What it has changed before stays changed, and whoever does the job again has to know that. */
function problemOf({ code, message, receipts }: FailedAgent): { code: string; message: string } {
  const says = code === 'not_wanted' ? 'A person has stopped this worker.' : message
  return { code, message: receipts.length === 0 ? says : `${says} Before that it has done ${receipts.length === 1 ? 'one action, and it stays' : `${receipts.length} actions, and they stay`} done.` }
}

/** So many workers at the same time. Whoever comes first gets the next free place. */
class Places {
  private readonly waiting: Array<PromiseWithResolvers<number>> = []
  /** Since when each free place is free. */
  private readonly free: number[]
  private closed: { error: unknown } | null = null

  constructor(count: number) {
    this.free = Array.from({ length: count }, () => 0)
  }

  /** `since`: when the place became free. `free` gives it back, and says when that was. */
  async take(): Promise<{ since: number; free(at: number): void }> {
    if (this.closed) throw this.closed.error
    let since: number
    if (this.free.length > 0) since = this.free.splice(this.free.indexOf(Math.min(...this.free)), 1)[0]!
    else {
      const turn = Promise.withResolvers<number>()
      this.waiting.push(turn)
      since = await turn.promise
    }
    return {
      since,
      free: (at) => {
        const next = this.waiting.shift()
        if (next) next.resolve(at)
        else this.free.push(at)
      },
    }
  }
  /** Nobody gets one any more. */
  close(error: unknown): void {
    this.closed = { error }
    for (const { reject } of this.waiting.splice(0)) reject(error)
  }
}
