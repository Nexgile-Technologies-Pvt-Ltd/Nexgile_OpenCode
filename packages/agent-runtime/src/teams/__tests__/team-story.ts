/**
 * Plays made-up teams (`made-up-team.ts`) with the real engine, gateway, ledger, record, inbox, stops and database. Meanwhile people say yes
 * or no, late or never, an operator stops agents and lets them go on, somebody cancels, the program ends in the middle, answers get lost, and
 * a step that failed is tried again. `team-rules.ts` says what has to hold when a run is over. While it goes on, the made-up model looks that
 *   - the same call asks the same, also after the program had ended;
 *   - every call of a tool has its answer, in the order in which the model asked;
 *   - no call leaves that could pass the budget of the agent, of the one that asked it, or of the case;
 *   - what was stopped before a call began does not go on.
 */
import { expect } from 'bun:test'
import type { ModelClient, ModelRequest, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { attemptAtWork, stepAtWork } from '../../engine/step-at-work.ts'
import { attemptEvents, Gateway, StoredFacts } from '../../gateway/index.ts'
import { PostgresLedger, sweepArea } from '../../ledger/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { verifyRecord } from '../../record/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { openConnections } from '../../store/testing/index.ts'
import { known, type Random, randomFrom, ScriptedModel } from '../../testing/index.ts'
import { StoredRights, whoAskedWhom } from '../index.ts'
import { answerOf, type MadeUpTeam, madeUpTeam, numberOf } from './made-up-team.ts'
import { askedAt, type Change, placeOf, type Told, whatIsWrong } from './team-rules.ts'

const OTTO = { kind: 'person', id: 'otto' } as const
const LONG = 3_600_000

export interface Trouble {
  /** The program ends in the middle. */
  crashes?: boolean
  /** An operator holds an agent, a run or a tool, and lets it go on. */
  stops?: boolean
  /** Somebody cancels a run now and then. */
  cancels?: boolean
  /** A failed step is tried again. */
  again?: boolean
  /** Answers get lost, and the business system says no. */
  losses?: boolean
  /** Of some lost ones only a person finds out how they ended. */
  unknown?: boolean
}

const agentOf = ({ instructions }: ModelRequest): string => /You are ([a-z]+-\d+)\./.exec(instructions)![1]!

interface Playing {
  team: MadeUpTeam
  runId: string
  retries: number
  isOver: boolean
  /** Somebody cancels it when so many of its steps have begun. */
  cancelAt: number | null
}

/** What was taken from a budget, as the model saw it. */
interface Purse {
  spent: number
  /** The most that the calls at work can cost. */
  open: number
}

export class TeamStory {
  /** Everything that disagreed, over all plays. */
  readonly wrong: string[] = []
  /** What stands in the business system since this play began. */
  readonly changes: Change[] = []
  private booked = 0
  /** The stops that hold, and since when. */
  private readonly stops = new Map<string, { covers: 'agent' | 'run' | 'tool'; id: string; since: number }>()
  /** What each call of a model did cost, and the most that it can have cost. */
  private readonly paid = new Map<string, { cost: number; most: number }>()
  /** How often something happened, to see that a play was worth it. */
  readonly counts: Record<string, number> = {}
  private readonly model = new ScriptedModel((request) => answerOf(this.at().name, request))
  /** By the id of a run, also of one that a step started. */
  private readonly playing = new Map<string, Playing>()
  private readonly asked = new Map<string, string>()
  private readonly purses = new Map<string, Purse>()
  private trouble: Trouble = {}
  private ledger!: PostgresLedger
  private gateway!: Gateway

  private constructor(readonly w: RunsWorld) {}

  static async open(): Promise<TeamStory> {
    const story = new TeamStory(await RunsWorld.open())
    story.connect()
    return story
  }

  private count(what: string): void {
    this.counts[what] = (this.counts[what] ?? 0) + 1
  }

  /** The gateway and the model of one program. After a restart there have to be new ones. */
  private connect(): void {
    const { w } = this
    const { store } = w.t
    const { clock, record, approvals } = w
    const packages = w.packageSource
    const { content, stops } = w.services
    this.ledger = new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store) })
    this.gateway = new Gateway({
      packages, facts: new StoredFacts(store), policy: createPolicyDecider({ packages }), content, stops, approvals, record, clock, log: { warn: () => {} }, ledger: this.ledger,
      observations: new StoredObservations({ store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } }), connectors: { of: async () => this.shop() }, rights: new StoredRights({ store, clock }),
    })
    w.outside.gateway = this.gateway
    const models: ModelClient = {
      highestCost: (request) => this.model.highestCost(request),
      call: async (request, signal) => {
        await this.know(stepAtWork()!.runId)
        const { name } = this.at()
        this.asksTheSame(name, request)
        this.answersFit(name, request)
        await this.mayGoOn(agentOf(request))
        const pay = await this.take(request)
        await Bun.sleep(numberOf(name) % 12)
        const answer = await this.model.call(request, signal)
        pay(Number(answer.costUsd))
        return answer
      },
    }
    w.outside.models = models
  }

  /** Which call this is. The id of a run is another one each time, and the same story has to come out. */
  private at(): { name: string; runId: string; key: string; run: Playing } {
    const { runId, key } = stepAtWork()!
    const run = this.playing.get(runId)!
    return { runId, key, run, name: `${run.team.seed} ${runId === run.runId ? '' : 'inner'} ${key}` }
  }

  /** A run that a step started is played with the one around it. */
  private async know(runId: string): Promise<void> {
    if (this.playing.has(runId)) return
    const [row] = (await this.w.sql`select parent_run_id as parent from runs where id = ${runId}`) as Array<{ parent: string }>
    this.playing.set(runId, this.playing.get(row!.parent)!)
  }

  private asksTheSame(name: string, { instructions, messages, tools }: ModelRequest): void {
    const now = JSON.stringify([instructions, messages, tools])
    const then = this.asked.get(name) ?? now
    if (then !== now) this.wrong.push(`${name} asked something else the second time:\n${then}\n${now}`)
    this.asked.set(name, now)
  }

  private answersFit(name: string, { messages }: ModelRequest): void {
    messages.forEach((message, at) => {
      if (message.role !== 'assistant') return
      const calls = message.toolCalls.map(({ callId }) => callId).join()
      const answers = messages.slice(at + 1, at + 1 + message.toolCalls.length).map((one) => (one.role === 'tool' ? one.callId : one.role)).join()
      if (calls !== answers) this.wrong.push(`${name}: ${calls} got the answers ${answers}`)
    })
  }

  /** Takes the most that this call can cost from every budget that it counts for. It is given back with what it did cost. */
  private async take(request: ModelRequest): Promise<(cost: number) => void> {
    const { runId, key, name, run } = this.at()
    const { pkg } = run.team
    const place = placeOf(key)
    const lead = askedAt(place)?.lead
    const agent = agentOf(request)
    if (lead === undefined) this.agents.set(`${runId} ${place}`, agent)
    const budgets: Array<[name: string, dollars: string | undefined]> = [
      [`${runId} ${place}`, pkg.agents[agent]!.budget.money.amount],
      ...(lead === undefined ? [] : [[`${runId} ${lead}`, pkg.agents[this.agents.get(`${runId} ${lead}`)!]!.budget.money.amount] as [string, string]]),
      [`${run.runId} case`, pkg.workflows.flow!.budget?.money.amount],
      ...(runId === run.runId ? [] : [[`${runId} case`, pkg.workflows.inner!.budget?.money.amount] as [string, string | undefined]]),
    ]
    const highest = await this.model.highestCost(request)
    const most = highest.kind === 'cost' ? Number(highest.usd) : 0
    // who asks the same once more never got the answer: nobody knows what it cost
    const lost = this.paid.get(`${runId} ${key}`)
    this.paid.delete(`${runId} ${key}`)
    const purses = budgets.map(([whose, dollars]) => {
      const purse = this.purses.get(whose) ?? { spent: 0, open: 0 }
      this.purses.set(whose, purse)
      if (lost) purse.spent += lost.most - lost.cost
      purse.open += most
      if (dollars !== undefined && purse.spent + purse.open > Number(dollars) + 1e-9) this.wrong.push(`${name} can cost ${most}, and ${purse.spent} of ${dollars} are spent for ${whose} and ${purse.open - most} may be`)
      return purse
    })
    return (cost) => {
      this.paid.set(`${runId} ${key}`, { cost, most })
      for (const purse of purses) {
        purse.open -= most
        purse.spent += cost
      }
    }
  }

  /** What a person stopped before this step of the engine began must not go on. */
  private async mayGoOn(...names: string[]): Promise<void> {
    if (this.stops.size === 0) return
    const { runId, key, name } = this.at()
    const [step] = (await this.w.sql`select extract(epoch from started_at)::float8 * 1000 as at, attempt from agent_engine.steps where run_id = ${runId} and step_key = ${key}`) as [{ at: number; attempt: number }]
    // A program that has ended can still be at this call when the next program begins the step again. The time is that of the new attempt then, which comes here itself
    if (step.attempt !== attemptAtWork()!.number) return this.count('begun again by the next program')
    for (const { covers, id, since } of this.stops.values()) if (since < step.at && [...names, runId].includes(id)) this.wrong.push(`${name} went on, and the ${covers} "${id}" was stopped`)
  }

  /** By run and step: which agent asked the helpers there. */
  private readonly agents = new Map<string, string>()

  private shop(): ToolConnector {
    const done = (output: Record<string, string>): ToolOutcome => ({ kind: 'done', output, at: this.w.clock.now().toISOString(), version: null, more: false, notes: [] })
    const lost: ToolOutcome = { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    const closed: ToolOutcome = { kind: 'refused', code: 'closed', message: 'Closed.' }
    return {
      kind: 'http',
      read: async ({ operation, input }: ToolCall) => {
        const { key } = stepAtWork() ?? { key: '' }
        await Bun.sleep(key.length % 7)
        if (!String(operation.path).startsWith('/done/')) await this.mayGoOn('look')
        const [, action] = /^\/done\/(\w+)/.exec(String(operation.path)) ?? []
        if (action === undefined) return this.trouble.losses && numberOf(`${key} ${input.tag as string}`) % 20 === 0 ? closed : done({ seen: `What stands at ${input.tag as string}.` })
        if (this.trouble.unknown && numberOf(String(input.tag)) % 3 === 0) return lost
        return done({ status: this.changes.some((one) => one.action === action && one.tag === input.tag) ? 'yes' : 'no' })
      },
      write: async (call: ToolCall) => {
        const { operation, input, key: sentAs, attemptId } = call
        const { key, runId } = stepAtWork()!
        await Bun.sleep(key.length % 7)
        // who sends the same key again gets the first answer
        const before = this.changes.find((one) => one.sentAs === sentAs)
        if (before) return done({ id: before.id })
        const action = operation.path === '/notes' ? 'note' : 'pay'
        await this.mayGoOn(action)
        const fate = this.trouble.losses ? numberOf(`${key} ${input.tag as string}`) % 100 : 100
        if (fate < 5) return closed
        if (fate < 8) return lost
        const id = `${++this.booked}`
        this.count('changed')
        this.changes.push({ id, attemptId, sentAs, runId, key, action, tag: input.tag as string, amount: Number(input.amount ?? 0), at: this.w.clock.now().getTime() })
        return fate < 12 ? lost : done({ id })
      },
    }
  }

  /** Plays these teams side by side until all of them are over, and looks at each. */
  async play(seeds: readonly number[], trouble: Trouble = {}): Promise<void> {
    const { w } = this
    this.trouble = trouble
    // the same team can be played again with another kind of trouble
    this.asked.clear()
    this.changes.length = 0
    this.wrong.length = 0
    const random = randomFrom(seeds[0]!)
    const chance = (percent: number) => random.below(100) < percent
    const all: Playing[] = []
    for (const seed of seeds) {
      const run = { team: madeUpTeam(seed), runId: Bun.randomUUIDv7(), retries: 0, isOver: false, cancelAt: trouble.cancels && chance(20) ? 1 + random.below(40) : null }
      this.playing.set(run.runId, run)
      all.push(run)
      await openConnections(w.t.store, 'finance', run.team.pkg)
      await w.start(run.team.pkg, { tag: `t${seed}`, items: ['a', 'b', 'c'].slice(0, 1 + (seed % 3)) }, { runId: run.runId })
    }
    const held: Array<{ stopId: string; rounds: number }> = []
    const lift = async (stop: (typeof held)[number]) => {
      this.stops.delete(stop.stopId)
      expect(await w.switches.lift('finance', stop.stopId, 'Repaired.', OTTO)).toBeOneOf(['lifted', 'over'])
      held.splice(held.indexOf(stop), 1)
    }
    let before = ''
    let quietSince = performance.now()
    let lastCrash = 0
    for (;;) {
      for (const run of all) if (!run.isOver) await this.hear(run, chance)
      const open = all.filter(({ isOver }) => !isOver)
      if (open.length === 0) break
      await this.people(random, chance)
      if (trouble.cancels) await this.cancel(open)
      for (const stop of [...held]) if (--stop.rounds <= 0) await lift(stop)
      if (trouble.stops && held.length < 3 && chance(50)) await this.stop(random, random.pick(open), held)
      if (trouble.stops) await w.keeper.round()
      const [now] = (await w.sql`select count(*)::int as steps, count(*) filter (where ended_at is null)::int as busy, (select count(*)::int from run_events) as events from agent_engine.steps`) as [{ steps: number; busy: number; events: number }]
      // each new program waits a second until it takes over, so it ends only when some work was done
      if (trouble.crashes && now.steps > lastCrash + 25 && chance(30)) {
        lastCrash = now.steps
        this.count('crashed')
        await w.restart()
        this.connect()
      }
      const state = JSON.stringify(now)
      if (state !== before) {
        before = state
        quietSince = performance.now()
      } else if (performance.now() - quietSince > 150) {
        // an action whose answer got lost waits in the middle of its step until the system has to know of it
        if (now.busy > 0) w.clock.forward(2_000)
        else await w.forward(chance(80) ? 2_000 : random.pick([LONG / 2, LONG / 2, 20 * LONG]))
        quietSince = performance.now()
      }
      await Bun.sleep(10)
    }
    for (const stop of [...held]) await lift(stop)
    // what a program left behind when it ended
    w.clock.forward(LONG)
    await this.sweep()
    for (const run of all) await this.look(run)
  }

  /** A person lets a run that failed go again, now and then. */
  private async hear(run: Playing, chance: (percent: number) => boolean): Promise<void> {
    const { w } = this
    const ended = await w.engine.result(run.runId)
    if (!ended) return
    if (!this.trouble.again || ended.status !== 'failed' || ended.step === null || run.retries >= 2 || !chance(60)) {
      run.isOver = true
      return
    }
    run.retries++
    this.count('tried again')
    // The stop of a run ends itself when the run is over (docs/agents/stops.md). One that nobody has ended yet still holds
    for (const [id, { covers, id: stopped }] of this.stops) {
      if (covers !== 'run' || stopped !== run.runId) continue
      const [stop] = (await w.sql`select ended_at is not null as over from stops where id = ${id}`) as [{ over: boolean }]
      if (stop.over) this.stops.delete(id)
    }
    // the budgets of the case and of the step are whole again
    for (const [id, one] of this.playing) if (one === run) for (const name of this.purses.keys()) if (name.startsWith(id)) this.purses.delete(name)
    expect(await w.engine.retryStep({ runId: run.runId, step: ended.step, by: 'otto', reason: 'Once more.' })).toBe('started')
  }

  private async people(random: Random, chance: (percent: number) => boolean): Promise<void> {
    const { w, trouble } = this
    for (const { id } of (await w.sql`select id from approvals where state = 'open' order by created_at, id`) as Array<{ id: string }>) {
      if (chance(30)) await w.approvals.decide({ areaId: 'finance', approvalId: id, person: random.pick(['lea', 'lea', 'hugo']), answer: chance(70) ? 'yes' : 'no', reason: 'So.' })
    }
    for (const { id } of (await w.sql`select id from questions where state = 'open' order by created_at, id`) as Array<{ id: string }>) {
      if (chance(30)) await w.questions.answer({ areaId: 'finance', questionId: id, person: 'lea', answer: { yes: chance(50) } })
    }
    if (chance(3)) await this.sweep()
    if (!trouble.unknown || !chance(20)) return
    for (const { attemptId } of await this.ledger.unknown('finance')) {
      const saw = this.changes.some((one) => one.attemptId === attemptId) ? 'happened' : 'not_happened'
      await this.ledger.answer('finance', attemptId, { person: 'otto', saw, where: 'The books', words: 'So.' })
      this.count(`looked, and it had ${saw}`)
    }
  }

  private async cancel(open: readonly Playing[]): Promise<void> {
    const steps = new Map(((await this.w.sql`select run_id, count(*)::int as steps from agent_engine.steps group by run_id`) as Array<{ run_id: string; steps: number }>).map((row) => [row.run_id, row.steps]))
    for (const run of open) {
      if (run.cancelAt === null || (steps.get(run.runId) ?? 0) < run.cancelAt) continue
      run.cancelAt = null
      if (await this.w.cancel(run.runId)) this.count('canceled')
    }
  }

  private async stop(random: Random, { team, runId }: Playing, held: Array<{ stopId: string; rounds: number }>): Promise<void> {
    const covers = random.pick(['agent', 'agent', 'run', 'tool'] as const)
    const id = { agent: random.pick(Object.keys(team.pkg.agents)), run: runId, tool: random.pick(['pay', 'note', 'look']) }[covers]
    const result = await this.w.switches.set('finance', { covers, id, form: 'pause', reason: 'Odd.' }, OTTO)
    if (result.kind !== 'set') return
    held.push({ stopId: result.stop.stopId, rounds: 2 + random.below(20) })
    this.stops.set(result.stop.stopId, { covers, id, since: Date.now() })
    this.count('stopped')
  }

  /** The Runtime looks by itself after the calls that nobody waits for any more. */
  private async sweep(): Promise<void> {
    await sweepArea(this.ledger, 'finance', (attempt) => this.gateway.toolsOf(attempt), { clock: this.w.clock, signal: new AbortController().signal, answerWithinMs: 1_000, isRestored: false })
  }

  private async look({ team, runId, retries }: Playing): Promise<void> {
    const { w } = this
    const { store } = w.t
    const runs = (await w.sql`select id, workflow, state, (cost_usd + cost_rest)::float8 as cost from runs where id = ${runId} or parent_run_id = ${runId} order by parent_run_id nulls first`) as Array<{ id: string; workflow: string; state: string; cost: number }>
    const told: Told[] = []
    for (const { id } of runs) {
      told.push(...(await w.kept(id)).map(({ actor, event, at, number }) => ({ runId: id, number, at: Date.parse(at), actor: actor as Told['actor'], event: known(event) })))
      expect((await verifyRecord({ store }, { areaId: 'finance', runId: id })).problem).toBeNull()
      const left = (await w.sql`
        select (select count(*) from approvals where run_id = ${id} and state = 'open')::int as approvals, (select count(*) from questions where run_id = ${id} and state = 'open')::int as questions,
          (select count(*) from stopped_runs where run_id = ${id})::int as stops,
          (select count(*) from limit_reservations r join action_attempts a on a.area_id = r.area_id and a.id = r.attempt_id where a.run_id = ${id} and r.state = 'reserved' and a.state in ('done', 'failed'))::int as reserved,
          (select count(*) from budget_calls where run_id = ${id})::int as calls`) as [Record<string, number>]
      // a call that a crash or a cancel cut off counts with the most that it can have cost, so it stays there
      if (this.counts.crashed || told.some(({ event }) => event.type === 'run.finished' && event.result !== 'done')) left[0].calls = 0
      if (Object.values(left[0]).some((n) => n > 0)) this.wrong.push(`${team.seed}: something is left of ${id}: ${JSON.stringify(left[0])}`)
    }
    const tree = await store.inArea('finance', (tx) => whoAskedWhom(tx, runId))
    this.wrong.push(...whatIsWrong({ team, runs, told, changes: this.changes.filter((one) => runs.some(({ id }) => id === one.runId)), tree, retries }))
    this.count(`run ${runs[0]!.state}`)
    for (const { event } of told) {
      if (event.type === 'model.called' && event.step.includes('/attempt-2/')) this.count('called by an agent that began anew')
      if (event.type === 'helper.asked') this.count('helper asked')
      if (event.type === 'question.answered') this.count(`question ${event.result}`)
      if (event.type === 'rule.decided') this.count('decided by a person')
      if (event.type === 'step.finished' && event.problem) this.count(`step ${event.problem.code}`)
      if (event.type === 'action.refused') this.count(`refused ${event.problem.code}`)
    }
  }
}
