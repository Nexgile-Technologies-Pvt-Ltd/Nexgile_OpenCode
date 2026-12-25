/**
 * Everything at the gateway in random order (`random-story.ts`), with a business system that only functions of a customer reach (ADK-4). Their
 * workers are lost before, during and after a booking, come back and say what they did, give calls back, go away, and get another key.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { JsonObject, ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { WorkersWorld } from '../../workers/__tests__/world.ts'
import { callIdOf, type GivenCall, type GivesBack, type SaidEnd, WorkerConnector, type WorkerExchange, type WorkerKey, WorkerRefused } from '../../workers/index.ts'
import { type Between, type Books, playOrders, type Random } from './random-story.ts'
import type { GatewayWorld } from './world.ts'

const REFUND = { name: 'refund', version: '1', kind: 'read' } as const
const BOOK = { name: 'book', version: '1', kind: 'action' } as const
const CANCEL = { name: 'cancel', version: '1', kind: 'action' } as const
const ALL = [REFUND, BOOK, CANCEL]
/** Longer than a worker may be silent. */
const SILENCE_MS = 45_000

/** One that the Runtime has given up, and what it did. */
interface Silent {
  call: GivenCall
  key: WorkerKey
  attemptId: string
}

class Customer implements Between {
  private books!: Books
  private random!: Random
  private say: (line: string) => void = () => {}
  private exchange!: WorkerExchange
  private key!: WorkerKey
  private over = new AbortController()
  private loops: Array<Promise<void>> = []
  private silent: Silent[] = []
  private isAway = false
  private isCalm = false

  constructor(
    private readonly w: GatewayWorld,
    private readonly workers: WorkersWorld,
  ) {
    workers.clock.now = () => w.people.clock.now()
  }

  deeds({ one }: Random): Array<() => Promise<unknown>> {
    const some = (deed: () => Promise<unknown>, ...often: number[]) => Array.from({ length: one(often) }, () => deed)
    return [...some(() => this.comesBack(), 1, 3), ...some(() => this.goesOrComes(), 0, 0, 1), ...some(() => this.anotherKey(), 0, 0, 1), ...some(() => this.timePasses(), 0, 1)]
  }

  async prepare(pkg: AgentPackage): Promise<void> {
    pkg.connections!.connections.ledgerly = { kind: 'worker', access: 'itself' } as never
    for (const [tool, { name, version }] of [[pkg.reads['get-refund']!, REFUND], [pkg.actions['book-refund']!, BOOK], [pkg.actions['cancel-refund']!, CANCEL]] as const) tool.call = { function: name, version }
    await openConnections(this.w.people.t.store, 'finance', pkg)
    Object.assign(this, { silent: [], isAway: false, isCalm: false })
    this.key = await this.workers.key()
  }

  async begin(books: Books, random: Random, say: (line: string) => void): Promise<WorkerConnector> {
    Object.assign(this, { books, random, say, over: new AbortController() })
    this.exchange = this.workers.exchange()
    // it can be younger than the backup that came back
    if (((await this.workers.sql`select id from access_keys where id = ${this.key.id}`) as unknown[]).length === 0) this.key = await this.workers.key()
    // it judges nobody before it has listened for a while
    await this.timePasses()
    if (!this.isAway) this.come()
    return new WorkerConnector(this.exchange, 500)
  }

  async end(): Promise<void> {
    this.over.abort()
    this.exchange.leave()
    await Promise.all(this.loops.splice(0))
  }

  /** The Runtime knows a worker as long as it asks for work. */
  async ready(): Promise<void> {
    if (this.w.stop({} as never)) this.workers.stopped.add('ledgerly')
    else this.workers.stopped.clear()
    if (this.isAway && this.random.chance(0.5)) await this.goesOrComes()
    if (this.isAway) return
    for (let n = 0; (await this.exchange.here('finance', 'ledgerly')).length === 0; n++) {
      if (n === 200) throw new Error('No worker came')
      await Bun.sleep(5)
    }
  }

  async calm(): Promise<void> {
    this.isCalm = true
    if (this.isAway) await this.goesOrComes()
    await this.timePasses()
  }

  async drop(): Promise<void> {
    await this.workers.stop()
  }

  private come(): void {
    const { exchange, over } = this
    const work = async (worker: string): Promise<void> => {
      while (!over.signal.aborted) {
        const { key } = this
        const call = await this.workers.next(exchange, key, ALL, { waitMs: 50, worker, signal: over.signal }).catch((err: unknown) => {
          // the workers got another one in the meantime
          if (err instanceof WorkerRefused && err.code === 'key_ended') return null
          console.log('LOOP', err)
          throw err
        })
        if (call) void this.does(call, key)
      }
    }
    this.loops.push(work('w-1'), work('w-2'))
  }

  private async goesOrComes(): Promise<void> {
    this.isAway = !this.isAway
    this.say(this.isAway ? 'the workers go away' : 'the workers come')
    if (!this.isAway) return this.come()
    this.over.abort()
    await Promise.all(this.loops.splice(0))
    this.over = new AbortController()
  }

  private async anotherKey(): Promise<void> {
    const old = this.key
    this.key = await this.workers.key()
    await this.workers.revoke(old)
    // nobody can speak with the old one any more
    this.silent = this.silent.filter(({ key }) => key !== old)
    this.say('the workers get another key')
  }

  private async timePasses(): Promise<void> {
    await this.exchange.round()
    this.w.people.clock.forward(SILENCE_MS)
    await this.exchange.round()
  }

  /** A function of the customer runs. */
  private async does(call: GivenCall, key: WorkerKey): Promise<void> {
    const { chance } = this.random
    const isAction = call.kind === 'action'
    const goesWrong = (part: number): boolean => isAction && !this.isCalm && chance(part)
    if (goesWrong(0.04)) {
      this.say('a worker is lost before it begins')
      return this.timePasses()
    }
    if (goesWrong(0.04)) return void (await this.ends(call, key, { givenBack: true }))
    if ((await this.exchange.alive(key, call.ticket)) !== null) return
    const attemptId = isAction ? await this.attemptOf(call) : null
    const toBooks = { input: call.input as JsonObject, attemptId } as ToolCall
    const outcome = await (isAction ? this.books.write(toBooks) : this.books.read(toBooks))
    if (goesWrong(0.04)) {
      this.say('a worker is ended while it works')
      return void (await this.ends(call, key, { givenBack: true }))
    }
    if (outcome.kind !== 'not_known' || !isAction) return void (await this.ends(call, key, endOf(outcome)))
    if (chance(0.7)) this.silent.push({ call, key, attemptId: attemptId! })
    await this.timePasses()
  }

  private async ends(call: GivenCall, key: WorkerKey, end: SaidEnd | GivesBack): Promise<string | null> {
    return this.exchange.result(key, call.ticket, end)
  }

  private async attemptOf({ ticket }: GivenCall): Promise<string> {
    return ((await this.workers.row(callIdOf(ticket)!)) as { question: string }).question
  }

  /** One that was cut off says now how it ended. */
  private async comesBack(): Promise<void> {
    const one = this.silent.shift()
    if (!one) return
    const { call, key, attemptId } = one
    const booking = this.books.bookings.find((booking) => booking.attemptId === attemptId || booking.canceled?.attemptId === attemptId)
    const answer = await this.ends(call, key, booking ? { output: { refundId: booking.id } } : { error: { code: 'failed', message: 'It did not work.', again: true, nothingHappened: true } })
    this.say(`a worker is back and says that ${booking ? 'it did it' : 'nothing happened'}: ${answer ?? 'taken'}`)
  }
}

function endOf(outcome: ToolOutcome): SaidEnd {
  if (outcome.kind === 'done') return { output: outcome.output }
  const { code, message } = outcome
  return { error: { code, message, again: outcome.kind !== 'refused', nothingHappened: outcome.kind !== 'not_known' } }
}

playOrders(20, async (w) => new Customer(w, await WorkersWorld.on(w.people.t, 'ledgerly')))
