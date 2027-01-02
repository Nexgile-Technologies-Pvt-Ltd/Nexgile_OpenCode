/**
 * The load of the walk with many at once (LST-4): people with the app open, alarms at the addresses of tasks, builds that start threads and wait for
 * them, pull requests, and visitors of shared apps. Each part goes at its own pace and does not wait for the others. Whoever gets no answer asks
 * again with the same id, as such programs do; what was accepted is written down, and `compare.ts` looks for it on both sides.
 */
import type { Behaviour } from './runner.ts'
import type { Answer, Asker, Platform } from './platform.ts'
import type { CoworkWorld, Side } from './world.ts'
import { SHARE_OF_THE_LARGE } from './world.ts'

export interface SentMessage { side: Side; address: { path: string; taskId: string; workspaceId: string }; number: number; at: number }
export interface StartedThread { side: Side; key: string; id: string; workspaceId: string; token: string; at: number; version: number; isEnded: boolean; messages: Array<{ id: string; at: number }> }
export interface OpenedPull { side: Side; repository: string; number: number; at: number }

/** How often each part does its thing. `null` for a part that rests. */
export interface Pace {
  /** Seconds between two pages of a person. */
  page: number | null
  /** Milliseconds between two visits of a shared app. */
  visit: number | null
  /** Seconds between two messages to a thread that works. */
  threadMessage: number | null
  /** Seconds between two messages at the address of a real workspace, and between two threads there: its agent is a program that starts each time. */
  real: number | null
}
const PACE: Pace = { page: 60, visit: 2_000, threadMessage: 60, real: 20 }

/** What can be raised for itself: people who open pages, messages at addresses, threads, pull requests, visitors of shared apps, calls that wait. */
export const PARTS = ['people', 'messages', 'threads', 'pullRequests', 'previews', 'waitingCalls'] as const
export type Part = (typeof PARTS)[number]

/** Machines from which the alarms of one organisation come. */
const SENDERS = 8
const pick = <T>(all: readonly T[]): T => all[Math.floor(Math.random() * all.length)]!
/** What a person's browser asks for when a page of Cowork opens. */
const PAGES: ReadonlyArray<(org: string) => string[]> = [
  org => ['/api/v1/me', `/api/v1/orgs/${org}/workspaces`, '/api/v1/me/notifications?limit=20'],
  org => [`/api/v1/orgs/${org}/work`, `/api/v1/orgs/${org}/work/waiting`],
  org => [`/api/v1/orgs/${org}/threads?limit=25`, `/api/v1/orgs/${org}/work/waiting`],
]

export class Load {
  readonly messages = new Map<string, SentMessage>()
  readonly threads = new Map<string, StartedThread>()
  readonly pulls: OpenedPull[] = []
  /** What was asked for and refused with a sentence: a limit was met. By the sentence. */
  readonly limits = new Map<string, number>()
  /** Things that nobody took within the time that a sender goes on. */
  readonly givenUp: string[] = []
  /** Streams of news that are open now, and events that came. */
  streams = 0
  events = 0
  /** Asked now and without an answer. */
  open = { messages: 0, threads: 0, waiting: 0 }
  private isOver = false
  private readonly running: Array<Promise<void>> = []
  private readonly platform: Platform
  /** How many times of the full load each part makes now. */
  private readonly factors = Object.fromEntries(PARTS.map(part => [part, 1])) as Record<Part, number>
  readonly pace: Pace = { ...PACE }

  constructor(private readonly world: CoworkWorld, private readonly log: (line: string) => void) {
    this.platform = world.platform
  }

  /** Until `stop`. */
  private each(ms: () => number, what: () => unknown): void {
    this.running.push((async () => {
      let next = performance.now() + Math.random() * ms()
      while (!this.isOver) {
        const wait = next - performance.now()
        if (wait > 0) await Bun.sleep(Math.min(wait, 500))
        if (performance.now() < next) continue
        next = Math.max(next + ms(), performance.now() - 5_000)
        void what()
      }
    })())
  }

  /** One part, or all of them, makes so many times its load from now on. */
  raise(part: Part | 'all', factor: number): void {
    for (const one of part === 'all' ? PARTS : [part]) this.factors[one] = factor
  }

  /** As many places as there are to be now, each of which goes on with the next thing when one is over; `n` is the place. */
  private places(count: () => number, what: (n: number) => Promise<unknown>): void {
    const taken = new Set<number>()
    this.running.push((async () => {
      while (!this.isOver) {
        for (let n = 0; n < count(); n++) {
          if (taken.has(n)) continue
          taken.add(n)
          this.running.push((async () => {
            while (!this.isOver && n < count()) await what(n)
            taken.delete(n)
          })())
        }
        await Bun.sleep(500)
      }
    })())
  }

  private forever(what: () => Promise<unknown>): void {
    this.running.push((async () => {
      while (!this.isOver) await what()
    })())
  }

  /** The side whose turn it is: nine of ten are of the large one. */
  private side = (): Side => (Math.random() < SHARE_OF_THE_LARGE ? this.world.sides[0]! : pick(this.world.sides.slice(1)))

  start(): this {
    const { size, sides, real } = this.world
    const people = sides.flatMap(side => side.people.map(person => ({ side, person })))
    for (const asker of people) {
      this.forever(() => this.listen(asker))
      this.each(() => ((this.pace.page ?? 60) * 1_000) / this.factors.people, () => this.pace.page !== null && this.page(asker))
    }
    this.each(() => 1_000 / (size.messagesPerSecond * this.factors.messages), () => this.message())
    this.places(() => size.threads * this.factors.threads, n => this.thread(n))
    this.places(() => size.waitingCalls * this.factors.waitingCalls, n => this.wait(n))
    if (size.pullRequestsPerHour > 0) this.each(() => 3_600_000 / (size.pullRequestsPerHour * this.factors.pullRequests), () => this.pull())
    for (const side of sides) for (const preview of side.previews) this.each(() => (this.pace.visit ?? 2_000) / this.factors.previews, () => this.pace.visit !== null && this.visit(side, preview))
    for (const address of real?.side.addresses ?? []) {
      const space = real!.side.spaces.find(({ id }) => id === address.workspaceId)!
      this.each(() => (this.pace.real ?? 20) * 1_000, () => this.pace.real !== null && this.message(real!.side, address))
      this.forever(async () => {
        await Bun.sleep((this.pace.real ?? 20) * 1_000 * (0.5 + Math.random()))
        if (this.pace.real !== null && !this.isOver) await this.follow(real!.side, space)
      })
    }
    return this
  }

  /** No new thing begins. What was asked gets a moment for its answer. */
  async stop(): Promise<void> {
    this.isOver = true
    await Bun.sleep(3_000)
    this.platform.leave()
    await Promise.race([Promise.all(this.running), Bun.sleep(30_000)])
  }

  // ── people ────────────────────────────────────────────────────────────────

  private async listen(asker: Asker): Promise<void> {
    const leave = new AbortController()
    const check = setInterval(() => this.isOver && leave.abort(), 1_000)
    try {
      const got = await this.platform.fetch('/api/v1/me/notifications/stream', { headers: { ...this.platform.headersOf(asker, 'GET'), accept: 'text/event-stream' }, signal: leave.signal })
      if (!got.ok || !got.body) {
        this.platform.note(asker.side, 'the stream of news', performance.now(), { status: got.status, text: await got.text(), body: null, retryAfter: null })
        await Bun.sleep(5_000)
        return
      }
      this.streams++
      try {
        for await (const some of got.body.pipeThrough(new TextDecoderStream() as never) as unknown as AsyncIterable<string>) {
          this.events += some.split('\nevent:').length - 1
          this.platform.look(asker.side, 'the stream of news', some)
        }
      } finally {
        this.streams--
      }
    } catch {
      // the program went away, or the walk is over
    } finally {
      clearInterval(check)
    }
    // as a browser does: `retry: 5000`, and not all of them in the same moment
    if (!this.isOver) await Bun.sleep(2_500 + Math.random() * 5_000)
  }

  private async page(asker: Asker): Promise<void> {
    await Promise.all(pick(PAGES)(asker.side.org.id).map(path => this.platform.ask(asker, 'GET', path, { as: path.replace(asker.side.org.id, ':org').replace(/\?.*/, '') })))
  }

  private async visit(side: Side, preview: Side['previews'][number]): Promise<void> {
    const got = await this.platform.visit(side, preview)
    if (got.status === 200 && !got.text.includes(preview.workspaceId)) this.platform.leaks.push(`the app of ${preview.workspaceId} says ${got.text.slice(0, 100)}`)
  }

  // ── asks again with the same id until it is taken ─────────────────────────

  /** For at most ten minutes. Null: refused for good, or nobody took it. */
  private async untilTaken(what: string, ask: () => Promise<Answer>): Promise<Answer | null> {
    const until = performance.now() + 600_000
    for (let n = 0; performance.now() < until; n++) {
      const got = await ask()
      if (got.status >= 200 && got.status < 300) return got
      if (got.status !== 0 && got.status < 500) {
        const sentence = `${got.status} ${(got.body as { error?: { message?: string } } | null)?.error?.message ?? got.text.slice(0, 200)}`.replace(/\d+ (seconds?|minutes?)/g, 'n $1')
        this.limits.set(`${what}: ${sentence}`, (this.limits.get(`${what}: ${sentence}`) ?? 0) + 1)
        if (got.status !== 429 && got.status !== 409) return null
      }
      if (this.isOver && n > 60) break
      await Bun.sleep(got.retryAfter ? Math.min(got.retryAfter, 60) * 1_000 * (1 + Math.random() / 2) : Math.min(30_000, 500 * 2 ** Math.min(n, 6)) * (0.5 + Math.random()))
    }
    this.givenUp.push(what)
    return null
  }

  // ── messages at addresses ─────────────────────────────────────────────────

  async message(side = this.side(), address = pick(side.addresses)): Promise<void> {
    const id = crypto.randomUUID()
    const machine = Math.floor(Math.random() * SENDERS)
    this.open.messages++
    try {
      const got = await this.untilTaken('a message', () => this.platform.ask({ side, machine }, 'POST', address.path, { as: 'a message at an address', headers: { 'idempotency-key': id }, body: { alarm: `The checkout is slow ${side.mark}`, id } }))
      if (got) this.messages.set(id, { side, address, number: (got.body as { number: number }).number, at: Date.now() })
    } finally {
      this.open.messages--
    }
  }

  // ── threads ───────────────────────────────────────────────────────────────

  /** One place of a build: it starts a thread, writes to it, and starts the next one when this one is finished. */
  private async thread(place: number): Promise<void> {
    const side = place % this.world.size.threads < this.world.size.threads * SHARE_OF_THE_LARGE ? this.world.sides[0]! : this.world.sides[1 + (place % (this.world.sides.length - 1))]!
    if (Math.random() < 0.9) await Bun.sleep(Math.random() * 10_000)
    if (!this.isOver) await this.follow(side, pick(side.spaces))
  }

  /** One thread, from its start to its end. */
  private async follow(side: Side, space: Side['spaces'][number]): Promise<void> {
    const [token, key] = [pick(side.tokens), crypto.randomUUID()]
    this.open.threads++
    const got = await this.untilTaken('a thread', () => this.platform.ask({ side, token }, 'POST', `/api/v1/orgs/${side.org.id}/threads`, {
      as: 'start a thread', headers: { 'idempotency-key': key }, body: { task: `Repair the build ${side.mark}`, workspaceId: space.id, repository: space.repository, budgetUsd: 5 },
    }))
    this.open.threads--
    if (!got) return void (await Bun.sleep(20_000))
    const { id, version = 1 } = got.body as { id: string; version?: number }
    const one: StartedThread = { side, key, id, workspaceId: space.id, token, at: Date.now(), version, isEnded: false, messages: [] }
    this.threads.set(id, one)
    let nextMessage = performance.now() + Math.random() * 60_000
    while (!this.isOver && !one.isEnded) {
      await Bun.sleep(1_000)
      if (this.pace.threadMessage === null || performance.now() < nextMessage) continue
      nextMessage = performance.now() + this.pace.threadMessage * 1_000
      await this.write(one)
    }
  }

  private async write(one: StartedThread): Promise<void> {
    const key = crypto.randomUUID()
    const got = await this.untilTaken('a message to a thread', () => this.platform.ask({ side: one.side, token: one.token }, 'POST', `/api/v1/orgs/${one.side.org.id}/threads/${one.id}/messages`, {
      as: 'write to a thread', headers: { 'idempotency-key': key }, body: { text: `Look at the second error too ${one.side.mark}` },
    }))
    if (got) one.messages.push({ id: (got.body as { message: { id: string } }).message.id, at: Date.now() })
  }

  /** A program that waits for the next change of a thread. */
  private async wait(n: number): Promise<void> {
    const large = n % this.world.size.waitingCalls < this.world.size.waitingCalls * SHARE_OF_THE_LARGE
    const all = [...this.threads.values()].filter(one => one.side.isLarge === large && !one.isEnded)
    if (all.length === 0) return void (await Bun.sleep(500))
    const one = pick(all)
    this.open.waiting++
    const got = await this.platform.ask({ side: one.side, token: one.token }, 'GET', `/api/v1/orgs/${one.side.org.id}/threads/${one.id}?waitFor=change&seconds=50&version=${one.version}`, { as: 'wait for a change', withinMs: 80_000 })
    this.open.waiting--
    if (got.status === 200) {
      const { version, state } = got.body as { version: number; state: string }
      one.version = Math.max(one.version, version)
      one.isEnded = ['finished', 'failed', 'stopped'].includes(state)
    } else await Bun.sleep((got.retryAfter ?? 1 + Math.random() * 3) * 1_000)
  }

  // ── pull requests ─────────────────────────────────────────────────────────

  async pull(side = this.side()): Promise<void> {
    const { repository } = pick(side.spaces)
    const k = crypto.randomUUID().slice(0, 8)
    const got = await fetch(`${this.world.github.apiUrl}/_dev/pulls/${repository}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: `Add up the orders ${side.mark}`, body: 'The total of all orders.', head: `change-${k}`, files: { [`src/total-${k}.ts`]: 'export const total = (all: number[]) => all.reduce((sum, one) => sum + one, 0)\n' } }),
    }).catch(() => null)
    // 502: it is open, and the platform did not take the news of it. GitHub does not send that again by itself
    const { number } = ((await got?.json().catch(() => null)) ?? {}) as { number?: number }
    if (!number) return this.log(`the made-up GitHub opened no pull request: ${got?.status}`)
    this.pulls.push({ side, repository, number, at: Date.now() })
  }

  behave = (how: Partial<Behaviour>): Promise<void> => this.world.behave(how)
}
