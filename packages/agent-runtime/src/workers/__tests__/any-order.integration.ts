/**
 * The calls of action workers in random orders of everything that can come between: workers that begin, fall silent, answer late or twice, or give
 * back what they have, runs that end, take a call back or ask again, systems that a person holds back, an engine that is away, and two programs of
 * the Runtime that look after the calls. After each step every call stands where `Plain` says, which has the rules of
 * docs/agents/worker-protocol.md in the plainest way.
 *
 * Each order has a number. To repeat one: `ANY_ORDER=17 bun run test:platform workers/__tests__/any-order`; to try more: `ANY_ORDER=1000-2000`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { workerSignal } from '../../contracts/index.ts'
import type { CallState, OfferedFunction } from '../../store/index.ts'
import { type Random, randomFrom } from '../../testing/random.ts'
import { type GivesBack, type SaidEnd, type WorkerExchange, type WorkerKey, WORKER_TIMES } from '../index.ts'
import { BOOK, TAX, WorkersWorld } from './world.ts'

const [FIRST = 1, LAST = process.env.ANY_ORDER ? FIRST : 40] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)
const STEPS = 80
const SECOND = 1000
const MINUTE = 60 * SECOND
const { givenMs, silentMs, graceMs, keepCallsMs } = WORKER_TIMES

interface PlainCall {
  id: string
  run: string
  step: string
  question: string
  fn: OfferedFunction
  amount: number
  endsWithRun: boolean
  timeoutMs: number
  beginBy: number
  /** Its place in the queue. */
  since: number
  /** A run that waits for a free worker is let in from then on. */
  inviteFrom: number
  state: CallState
  /** Who has it, or had it last. */
  ticket: string | null
  key: string | null
  givenAt: number
  begunAt: number
  heardAt: number
  /** How often a worker began with it and was lost, and how often one gave it back after its begin. */
  begins: number
  returns: number
  endedAt: number | null
  code: string | null
  isAnswered: boolean
  /** The run sleeps until it hears of the end. */
  isAwaited: boolean
}

/** What the exchange has to do, in the plainest words. */
class Plain {
  now = Date.UTC(2027, 0, 12, 8)
  calls: PlainCall[] = []
  readonly told: string[] = []
  readonly over = new Set<string>()
  isStopped = false
  engineIsAway = false

  isOpen(call: PlainCall): boolean {
    return call.endedAt === null
  }

  private isUnwanted(call: PlainCall): boolean {
    return call.endsWithRun && this.over.has(call.run)
  }

  /** The call that this question has already, so that no other one is made. */
  known(run: string, question: string): PlainCall | undefined {
    return this.calls.find((call) => call.run === run && call.question === question && (this.isOpen(call) || call.state === 'done' || (call.fn.kind === 'action' && call.state !== 'invited')))
  }

  /** What the same step asked for in vain keeps its place, and a run that was let in for nothing waits longer each time. */
  asked(call: Pick<PlainCall, 'id' | 'run' | 'step' | 'question' | 'fn' | 'amount' | 'endsWithRun' | 'timeoutMs' | 'beginBy'>, state: 'waiting' | 'wanted'): void {
    const inVain = this.calls.filter((one) => one.run === call.run && one.step === call.step && one.fn === call.fn && (one.state === 'invited' || one.code === 'no_worker'))
    const invited = inVain.filter((one) => one.state === 'invited').length
    this.calls.push({
      ...call, state, since: Math.min(this.now, ...inVain.map(({ since }) => since)), inviteFrom: this.now + (invited === 0 ? 0 : Math.min(60, 2 ** (invited - 1)) * SECOND),
      ticket: null, key: null, givenAt: 0, begunAt: 0, heardAt: 0, begins: 0, returns: 0, endedAt: null, code: null, isAnswered: false, isAwaited: state === 'wanted',
    })
  }

  /** The oldest one that these functions can take. */
  first(state: 'waiting' | 'wanted', functions: readonly OfferedFunction[]): PlainCall | undefined {
    return this.calls
      .filter((call) => call.state === state && functions.includes(call.fn) && !this.isUnwanted(call) && call.beginBy > this.now && (state === 'waiting' || call.inviteFrom <= this.now))
      .sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1))[0]
  }

  end(call: PlainCall, state: CallState, code: string | null): void {
    Object.assign(call, { state, code, endedAt: this.now })
    this.tell(call)
  }

  tell(call: PlainCall): void {
    if (!call.isAwaited || this.engineIsAway) return
    call.isAwaited = false
    this.told.push(`${call.run} ${workerSignal(call.id)}`)
  }

  /** Nobody wants it any more, so nobody hears of it. */
  cancel(call: PlainCall, code: string | null): void {
    call.isAwaited = false
    this.end(call, 'canceled', code)
  }

  /** What a worker hears when it asks whether it may begin, or says that it still works. */
  alive(ticket: string, key: string): string | null {
    const call = this.calls.find((one) => one.ticket === ticket)
    if (!call) return this.answerFor(ticket)
    if (call.key !== key) return 'too_late'
    if (this.isUnwanted(call) || call.state === 'canceled') return 'canceled'
    if (call.code === 'worker_lost' && call.fn.kind === 'action') return null
    if (call.state === 'begun') {
      call.heardAt = this.now
      return null
    }
    if (call.state !== 'given' || call.beginBy <= this.now) return 'too_late'
    if (this.isStopped) {
      this.end(call, 'failed', 'held_back')
      call.isAnswered = true
      return 'canceled'
    }
    Object.assign(call, { state: 'begun', begunAt: this.now, heardAt: this.now, begins: call.begins + 1 })
    return null
  }

  result(ticket: string, key: string, said: SaidEnd | GivesBack): string | null {
    const call = this.calls.find((one) => one.ticket === ticket)
    if (!call) return this.answerFor(ticket)
    if (call.key !== key) return 'too_late'
    if ('givenBack' in said) {
      if (call.state === 'canceled') return 'canceled'
      if (call.state === 'waiting') return null
      if (call.state !== 'given' && call.state !== 'begun') return 'too_late'
      if (call.state === 'begun' && (call.fn.kind === 'action' || call.returns === 10)) {
        this.end(call, call.fn.kind === 'action' ? 'unknown' : 'failed', 'stopped')
        call.isAnswered = true
        return null
      }
      if (call.state === 'begun') Object.assign(call, { begins: call.begins - 1, returns: call.returns + 1 })
      call.state = 'waiting'
      return null
    }
    if (call.isAnswered) return null
    if (call.state === 'canceled') return 'canceled'
    if (call.state !== 'given' && call.state !== 'begun' && call.state !== 'unknown') return 'too_late'
    if ('output' in said) this.end(call, 'done', null)
    else this.end(call, call.fn.kind === 'read' || said.error.nothingHappened ? 'failed' : 'unknown', said.error.code)
    call.isAnswered = true
    return null
  }

  /** Of a ticket that is not the newest of its call: another worker has it, or it is gone with its call. */
  private answerFor(ticket: string): string {
    return this.calls.some(({ id }) => ticket.startsWith(`wkt_${id.replaceAll('-', '')}`)) ? 'too_late' : 'unknown'
  }

  /** `judges`: the program was there long enough to know that a silence is the worker's. */
  round(judges: boolean, cleans: boolean): void {
    for (const call of this.calls.filter((one) => this.isOpen(one))) {
      const failed = call.fn.kind === 'action' ? 'unknown' : 'failed'
      if (this.isUnwanted(call)) this.cancel(call, null)
      else if ((call.state === 'waiting' || call.state === 'given') && call.beginBy <= this.now) this.end(call, 'failed', 'no_worker')
      else if (call.state === 'given' && call.givenAt + givenMs < this.now) call.state = 'waiting'
      else if (call.state !== 'begun' || !judges) continue
      else if (call.begunAt + call.timeoutMs + graceMs < this.now) this.end(call, failed, 'timeout')
      else if (call.heardAt + silentMs < this.now && (call.fn.kind === 'action' || call.begins >= 3)) this.end(call, failed, 'worker_lost')
      else if (call.heardAt + silentMs < this.now) call.state = 'waiting'
    }
    for (const call of this.calls) if (!this.isOpen(call)) this.tell(call)
    if (cleans) this.calls = this.calls.filter((call) => this.isOpen(call) || call.isAwaited || call.endedAt! >= this.now - keepCallsMs)
  }
}

class Order {
  private readonly plain = new Plain()
  private readonly programs: Array<{ exchange: WorkerExchange; judgesFrom: number | null; cleanedAt: number }>
  private readonly runs: string[] = []
  private readonly given: Array<{ ticket: string; key: WorkerKey }> = []
  private number = 0

  constructor(
    private readonly random: Random,
    private readonly keys: readonly WorkerKey[],
  ) {
    this.programs = [0, 1].map(() => ({ exchange: world.exchange(), judgesFrom: null, cleanedAt: 0 }))
  }

  async play(): Promise<void> {
    world.clock.now = () => new Date(this.plain.now)
    world.stopped.clear()
    world.engineIsAway = false
    world.signals.length = 0
    for (let i = 0; i < 4; i++) this.runs.push(await world.run())
    const steps: ReadonlyArray<[number, () => Promise<string>]> = [
      [14, () => this.ask()], [5, () => this.want()], [18, () => this.next()], [18, () => this.alive()], [12, () => this.result()], [12, () => this.round()], [12, () => this.pass()],
      [3, () => this.withdraw()], [3, () => this.cancelRead()], [5, () => this.sleep()], [3, () => this.lose()], [3, () => this.knock()], [2, () => this.forget()], [1, () => this.endRun()], [2, () => this.stop()], [2, () => this.engine()],
    ]
    const wheel = steps.flatMap(([weight, step]) => Array.from({ length: weight }, () => step))
    const happened: string[] = []
    for (let i = 0; i < STEPS; i++) {
      happened.push(await this.random.pick(wheel)())
      await this.compare(happened)
    }
    // no call is left without an end when all workers are gone and all runs are over
    for (const run of this.runs) await this.isOver(run)
    this.plain.engineIsAway = world.engineIsAway = false
    for (let i = 0; i < 2; i++) {
      this.plain.now += 5 * MINUTE
      happened.push(await this.round(this.programs[0]))
      await this.compare(happened)
    }
    expect({ happened, open: this.plain.calls.filter(({ endedAt }) => endedAt === null) }).toEqual({ happened, open: [] })
    await world.sql`delete from worker_calls`
  }

  private get exchange(): WorkerExchange {
    return this.random.pick(this.programs).exchange
  }

  private asked() {
    const { random } = this
    const fn = random.pick([TAX, BOOK])
    const run = random.pick(this.runs)
    const step = random.pick(['first', 'second'])
    const question = `${fn.name} ${step} ${random.below(2)}`
    // an action of the gateway goes on when its run is over
    return { fn, run, step, question, amount: ++this.number, endsWithRun: fn.kind === 'read' }
  }

  private async ask(): Promise<string> {
    const { fn, run, step, question, amount, endsWithRun } = this.asked()
    const timeoutMs = this.random.pick([20, 45, 600]) * SECOND
    // only what ends with its run may wait for a worker as long as it takes
    const beginWithinMs = this.random.pick([endsWithRun ? null : 40 * SECOND, 6 * SECOND, 40 * SECOND])
    const known = this.plain.known(run, question)
    const id = await world.ask(this.exchange, fn, { runId: run, step, question, input: { amount }, endsWithRun, timeoutMs, beginWithinMs, repeatKey: `key ${amount}` })
    if (known) expect(id).toBe(known.id)
    else this.plain.asked({ id, run, step, question, fn, amount, endsWithRun, timeoutMs, beginBy: beginWithinMs === null ? Infinity : this.plain.now + beginWithinMs }, 'waiting')
    return `${this.nameOf(id)} is asked: ${question}, ${timeoutMs / SECOND} s, begins within ${beginWithinMs}`
  }

  private async want(): Promise<string> {
    // often one that was let in and found no worker after all
    const { fn, run, step, question, amount } = { ...this.asked(), ...(this.random.below(2) === 0 && this.call(({ state }) => state === 'invited')) }
    const known = this.plain.known(run, question)
    const id = await this.exchange.want(world.asked(fn, run, { step, question, input: { amount }, endsWithRun: true }))
    if (known) expect(id).toBe(known.id)
    else this.plain.asked({ id, run, step, question, fn, amount, endsWithRun: true, timeoutMs: 0, beginBy: Infinity }, 'wanted')
    return `${this.nameOf(id)} is wanted: ${question}`
  }

  private async next(): Promise<string> {
    const { plain, random } = this
    const [key, functions] = [random.pick(this.keys), random.pick([[TAX, BOOK], [TAX], [BOOK]])]
    const [call, wanted] = [plain.first('waiting', functions), plain.first('wanted', functions)]
    const given = await world.next(this.exchange, key, functions, { worker: random.pick(['w-1', 'w-2']) })
    if (!call) {
      expect(given).toBeNull()
      if (wanted) plain.end(wanted, 'invited', null)
      return wanted ? `${this.nameOf(wanted.id)} is let in` : 'a worker finds nothing'
    }
    expect({ ...given, ticket: '' }).toEqual({
      ticket: '', name: call.fn.name, version: call.fn.version, kind: call.fn.kind, input: { amount: call.amount }, secrets: {}, key: `key ${call.amount}`, attempt: call.begins + call.returns + 1, timeoutMs: call.timeoutMs, runId: call.run, step: call.step,
    })
    Object.assign(call, { state: 'given', ticket: given!.ticket, key: key.id, givenAt: plain.now })
    this.given.push({ ticket: given!.ticket, key })
    return `${this.nameOf(call.id)} is given`
  }

  /** Mostly the newest of a call, by its own key; sometimes an old one, or another worker that has it from somewhere. */
  private ticket(): { ticket: string; key: WorkerKey } | null {
    const { given, plain, random } = this
    if (given.length === 0) return null
    const atWork = given.filter(({ ticket }) => plain.calls.some((call) => call.ticket === ticket && (call.state === 'given' || call.state === 'begun')))
    const { ticket, key } = random.pick(atWork.length > 0 && random.below(5) > 0 ? atWork : given)
    return { ticket, key: random.below(20) === 0 ? random.pick(this.keys) : key }
  }

  private async alive(): Promise<string> {
    const one = this.ticket()
    if (!one) return 'no worker has anything'
    const answer = await this.exchange.alive(one.key, one.ticket)
    const name = this.nameOfTicket(one.ticket)
    expect({ name, answer }).toEqual({ name, answer: this.plain.alive(one.ticket, one.key.id) as never })
    return `the worker of ${name} is alive: ${answer}`
  }

  private async result(): Promise<string> {
    const one = this.ticket()
    if (!one) return 'no worker has anything'
    const said = this.random.pick<SaidEnd | GivesBack>([
      { output: { tax: 19 } }, { output: { tax: 19 } }, { givenBack: true },
      { error: { code: 'broken', message: 'No.', again: true, nothingHappened: false } }, { error: { code: 'refused', message: 'No.', again: false, nothingHappened: true } },
    ])
    const answer = await this.exchange.result(one.key, one.ticket, said)
    const name = this.nameOfTicket(one.ticket)
    expect({ name, said, answer }).toEqual({ name, said, answer: this.plain.result(one.ticket, one.key.id, said) as never })
    return `the worker of ${name} says ${JSON.stringify(said)}: ${answer}`
  }

  /** One worker after the other begins and is never heard again. */
  private async lose(): Promise<string> {
    const happened: string[] = []
    for (let i = this.random.below(4); i >= 0; i--) {
      happened.push(await this.next(), await this.alive(), 'silence')
      this.plain.now += silentMs + 7
      happened.push(await this.round())
    }
    return happened.join('; ')
  }

  /** A run that was let in, and then found no free worker, waits again. Shortly before or after its pause, a worker has a free place. */
  private async knock(): Promise<string> {
    const waits = await this.want()
    const { inviteFrom } = this.plain.calls.at(-1)!
    this.plain.now = Math.max(this.plain.now, inviteFrom + this.random.pick([-3, 3]))
    return `${waits}; ${await this.next()}`
  }

  private async round(program = this.random.pick(this.programs)): Promise<string> {
    const { now } = this.plain
    program.judgesFrom ??= now + silentMs + givenMs
    const cleans = now - program.cleanedAt >= 10 * MINUTE
    if (cleans) program.cleanedAt = now
    await program.exchange.round()
    this.plain.round(now >= program.judgesFrom, cleans)
    return `program ${this.programs.indexOf(program)} looks after the calls`
  }

  private async pass(): Promise<string> {
    // no sum of these is a whole second, so that nothing falls on the last moment of a time
    const ms = this.random.pick([1_013, 4_007, 4_007, 11_003, 11_003, 31_019, 31_019, 70_001, 61 * MINUTE + 17])
    this.plain.now += ms
    return `${ms} ms later`
  }

  private call(isWanted: (call: PlainCall) => boolean): PlainCall | null {
    const calls = this.plain.calls.filter(isWanted)
    const open = calls.filter((one) => this.plain.isOpen(one))
    return calls.length === 0 ? null : this.random.pick(open.length > 0 && this.random.below(4) > 0 ? open : calls)
  }

  /** The step does not wait any more. */
  private async withdraw(): Promise<string> {
    const call = this.call(({ state }) => state !== 'wanted')
    if (!call) return 'nothing to withdraw'
    const isBack = call.state === 'waiting' || call.state === 'given'
    expect(await this.exchange.withdraw('finance', call.id, { code: 'not_awaited', message: 'Not awaited.', again: true, nothingHappened: true })).toBe(isBack)
    if (isBack) this.plain.cancel(call, 'not_awaited')
    return `${this.nameOf(call.id)} is withdrawn: ${isBack}`
  }

  private async cancelRead(): Promise<string> {
    const call = this.call(({ state }) => state !== 'wanted')
    if (!call) return 'nothing to cancel'
    await this.exchange.cancelRead('finance', call.id)
    if (call.state === 'waiting' || call.state === 'given' || (call.state === 'begun' && call.fn.kind === 'read')) this.plain.cancel(call, 'canceled')
    return `${this.nameOf(call.id)} is canceled`
  }

  private async sleep(): Promise<string> {
    const call = this.call(() => true)
    if (!call) return 'nothing to wait for'
    const isOpen = this.plain.isOpen(call)
    expect(await this.exchange.sleep('finance', call.id)).toBe(isOpen)
    if (isOpen) call.isAwaited = true
    return `the run of ${this.nameOf(call.id)} sleeps: ${isOpen}`
  }

  private async forget(): Promise<string> {
    const call = this.call(() => true)
    if (!call) return 'nothing to forget'
    await this.exchange.forget('finance', call.id)
    if (!this.plain.isOpen(call) && !call.isAwaited) this.plain.calls = this.plain.calls.filter((one) => one !== call)
    return `${this.nameOf(call.id)} is forgotten`
  }

  private async endRun(): Promise<string> {
    const run = this.random.pick(this.runs)
    await this.isOver(run)
    return `run ${this.runs.indexOf(run)} is over`
  }

  private async isOver(run: string): Promise<void> {
    if (!this.plain.over.has(run)) await world.endRun(run)
    this.plain.over.add(run)
  }

  private async stop(): Promise<string> {
    this.plain.isStopped = !this.plain.isStopped
    if (this.plain.isStopped) world.stopped.add('prices')
    else world.stopped.clear()
    return `a person holds the system back: ${this.plain.isStopped}`
  }

  private async engine(): Promise<string> {
    world.engineIsAway = this.plain.engineIsAway = !this.plain.engineIsAway
    return `the engine is away: ${this.plain.engineIsAway}`
  }

  private readonly names = new Map<string, string>()
  private nameOf(id: string): string {
    const name = this.names.get(id) ?? `call ${this.names.size + 1}`
    this.names.set(id, name)
    return name
  }
  private nameOfTicket(ticket: string): string {
    return [...this.names].find(([id]) => ticket.startsWith(`wkt_${id.replaceAll('-', '')}`))![1]
  }

  private async compare(happened: readonly string[]): Promise<void> {
    const rows = (await world.sql`select id, state, error ->> 'code' as code, signal_due as "isAwaited", ended_at as "endedAt", secrets is not null as "hasSecrets" from worker_calls order by id`) as Array<{ id: string; state: string; code: string | null; isAwaited: boolean; endedAt: Date | null; hasSecrets: boolean }>
    const standing = (all: ReadonlyArray<Pick<PlainCall, 'id' | 'code' | 'isAwaited' | 'endedAt'> & { state: string }>) => Object.fromEntries(all.map(({ id, state, code, isAwaited, endedAt }) => [this.nameOf(id), `${state} ${code} ${endedAt}${isAwaited ? ', its run sleeps' : ''}`]))
    expect({ happened, calls: standing(rows.map((row) => ({ ...row, endedAt: row.endedAt?.getTime() ?? null }))), told: world.signals.map(({ runId, name }) => `${runId} ${name}`).sort() })
      .toEqual({ happened, calls: standing(this.plain.calls), told: [...this.plain.told].sort() })
  }
}

let world: WorkersWorld
beforeAll(async () => {
  world = await WorkersWorld.open()
})
afterAll(() => world.close())

test(`${LAST - FIRST + 1} random orders: every call stands where the plain rules say`, async () => {
  const at = Date.UTC(2027, 0, 12, 8)
  world.clock.now = () => new Date(at)
  const keys = [await world.key(), await world.key()]
  for (let number = FIRST; number <= LAST; number++) await new Order(randomFrom(number), keys).play()
}, 60_000 + SECOND * (LAST - FIRST))
