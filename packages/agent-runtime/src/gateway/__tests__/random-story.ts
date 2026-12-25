/**
 * What happens at the gateway in any order. Agents ask, people say yes or no, take things back and say what they saw, answers get lost, reads
 * fail, the program stops, days pass, cases end and are forgotten, somebody stops the area, and the database comes back from a backup. The
 * order is random, and some of it is at the same time.
 *
 * `Books` is the business system and knows what was really done. After each step it is compared with what always holds:
 *   - nothing is booked while it stands there already;
 *   - what a person took back is booked again only with a yes of its own that came after that;
 *   - from 500 euros on, each booking has a yes of its own;
 *   - the bookings of a day stay within the limit;
 *   - while a stop holds, nothing is booked;
 *   - "done" is told only of what stands there, and an attempt that is over is what the books say;
 *   - in the end the limit has counted what was booked, no more and no less, the record of each run is right, and what is not booked yet can
 *     still be booked.
 *
 * Each order has a number. To repeat one: `ANY_ORDER=17 bun run test:platform any-order.integration`; to try more: `ANY_ORDER=1000-2000`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ActionResult, JsonObject, RunScope, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { sweepArea } from '../../ledger/index.ts'
import { CaseIsOpen, deletePersonalData, verifyRecord } from '../../record/index.ts'
import { Installation, openArea, Recoveries, recoveryOf } from '../../recovery/index.ts'
import { getRecovery } from '../../store/index.ts'
import { refundsPackage } from './package.ts'
import { book, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

const DAY = 24 * 3_600_000
const LIMIT = 1_000
const STEPS = 35
const [FIRST = 1, LAST = process.env.ANY_ORDER ? FIRST : null] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)

/** The same numbers for the same seed. */
export function randomOf(seed: number) {
  let a = seed * 0x9e3779b1
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  return { chance: (part: number) => next() < part, one: <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]! }
}
export type Random = ReturnType<typeof randomOf>

/** How the next call ends. `late`: it is done two seconds after the answer was lost. `stops_…`: the program ends while the call is out. */
type Next = 'books' | 'refuses' | 'not_reached' | 'loses_answer' | 'loses_call' | 'late' | 'stops_after' | 'stops_before'
interface Booking {
  id: string
  invoiceId: string
  amount: number
  attemptId: string
  at: number
  /** When the call left. */
  sentAt: number
  /** When it was canceled, and by which attempt. */
  canceled: { at: number; attemptId: string } | null
}

/** Refunds, as they really are. Nobody books here but the gateway. */
export class Books implements ToolConnector {
  readonly kind = 'http'
  private readonly all: Booking[] = []
  /** What is wrong with what was done. */
  readonly wrong: string[] = []
  next: Next[] = []
  readsFail = false
  private readonly later: Array<{ at: number; act: (at: number) => void }> = []
  constructor(
    private readonly now: () => number,
    private readonly stop: () => void,
    private readonly mayBook: (booking: Booking, before: Booking[]) => string | null,
  ) {}

  get bookings(): readonly Booking[] {
    for (const one of this.later.splice(0)) if (one.at <= this.now()) one.act(one.at); else this.later.push(one)
    return this.all
  }
  of(invoiceId: string): Booking[] {
    return this.bookings.filter((one) => one.invoiceId === invoiceId)
  }
  stands(invoiceId: string): Booking | undefined {
    return this.of(invoiceId).find(({ canceled }) => canceled === null)
  }

  async read(call: ToolCall): Promise<ToolOutcome> {
    if (this.readsFail) return { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    const last = this.stands(String(call.input.invoiceId)) ?? this.of(String(call.input.invoiceId)).at(-1)
    return this.done(last ? { refundId: last.id, status: last.canceled ? 'canceled' : 'booked', howOften: 1 } : { status: 'none' })
  }

  async write(call: ToolCall): Promise<ToolOutcome> {
    const { invoiceId, refundId, amount } = call.input as Record<string, string>
    const id = refundId ?? `rf-${this.bookings.length + 1}-${invoiceId}`
    const sentAt = this.now()
    const act = (at = this.now()): void => {
      if (refundId !== undefined) {
        const booking = this.all.find((one) => one.id === refundId)
        if (booking && !booking.canceled) booking.canceled = { at, attemptId: call.attemptId! }
        return
      }
      const booking: Booking = { id, invoiceId: invoiceId!, amount: Number(amount), attemptId: call.attemptId!, at, sentAt, canceled: null }
      const before = this.all.filter((one) => one.invoiceId === invoiceId)
      const problem = this.mayBook(booking, before)
      if (problem) this.wrong.push(`${id} of ${amount}: ${problem}`)
      this.all.push(booking)
    }
    await new Promise((resolve) => setTimeout(resolve, 1))
    const next = this.next.shift() ?? 'books'
    if (next === 'refuses') return { kind: 'refused', code: 'closed', message: 'This invoice is closed.' }
    if (next === 'not_reached') return { kind: 'not_sent', code: 'no_connection', message: 'No connection.' }
    if (next === 'late') this.later.push({ at: this.now() + 2_000, act })
    else if (next !== 'loses_call' && next !== 'stops_before') act()
    if (next === 'stops_before' || next === 'stops_after') this.stop()
    if (next !== 'books') return { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    return this.done({ refundId: id })
  }

  private done(output: JsonObject): ToolOutcome {
    return { kind: 'done', output, at: new Date(this.now()).toISOString(), version: null, more: false, notes: [] }
  }
}

/** What stands between the gateway and the books. Without one, the gateway calls them itself. */
export interface Between {
  /** Says in the package how the books are called. */
  prepare(pkg: AgentPackage): Promise<void>
  /** The program begins again, and this is its way to the books. */
  begin(books: Books, random: Random, say: (line: string) => void): Promise<ToolConnector>
  /** The program ends. */
  end(): Promise<void>
  /** Before somebody asks for something. */
  ready(): Promise<void>
  /** What can happen there, each as often as it stands here. */
  deeds(random: Random): Array<() => Promise<unknown>>
  /** From now on nothing goes wrong. */
  calm(): Promise<void>
  drop(): Promise<void>
}

let w: GatewayWorld
let between: Between | null = null
let recoveries: Recoveries
let installation: Installation
let tables: Array<{ name: string; columns: string }>
async function open(make?: (w: GatewayWorld) => Promise<Between>): Promise<void> {
  w = await gatewayWorld()
  const { t, questions, clock, sql } = w.people
  installation = new Installation({ store: t.store, clock })
  recoveries = new Recoveries({ store: t.store, questions, clock, lostLists: async () => null })
  w.parts.operators = recoveries
  tables = (await sql`
    select table_name as name, string_agg(quote_ident(column_name), ', ' order by ordinal_position) as columns
    from information_schema.columns join information_schema.tables using (table_schema, table_name)
    where table_schema = 'public' and table_type = 'BASE TABLE' and is_generated = 'NEVER' group by table_name`) as typeof tables
  between = make ? await make(w) : null
}

/** A copy of all rows, and the way back to it. */
async function backup(): Promise<() => Promise<void>> {
  const { sql } = w.people
  const all = (names: typeof tables): string => names.map(({ name }) => `public.${name}`).join(', ')
  // most of them are empty
  const withRows = async (): Promise<typeof tables> => {
    const found = (await sql.unsafe(tables.map(({ name }) => `select '${name}' as name where exists (select from public.${name})`).join(' union all '))) as Array<{ name: string }>
    return tables.filter(({ name }) => found.some((one) => one.name === name))
  }
  const then = await withRows()
  await sql.unsafe(`drop schema if exists backup cascade; create schema backup; ${then.map(({ name }) => `create unlogged table backup.${name} as table public.${name};`).join(' ')}`)
  return async () => {
    const back = then.map(({ name, columns }) => `insert into public.${name} (${columns}) overriding system value select ${columns} from backup.${name};`)
    const now = await withRows()
    // without the triggers, which would write to the record again
    await sql.begin((tx) => tx.unsafe(`set local session_replication_role = replica; truncate ${all([...new Set([...then, ...now])])} cascade; ${back.join(' ')}`))
  }
}

interface Asked {
  request: ActionRequest
  approvalId: string | null
}

class Story {
  readonly told: string[] = []
  readonly books: Books
  private closing = new AbortController()
  private runs: RunScope[] = []
  private asked: Asked[] = []
  private readonly receipts = new Set<string>()
  /** Each yes of a person, until a booking used it. `forAmount`: also that of an approval, not only of an operator after a restore. */
  private yes: Array<{ invoiceId: string; at: number; forAmount: boolean }> = []
  private restore: { back: () => Promise<void>; at: number } | null = null
  /** From the last backup that was brought back until then, nobody in the Runtime knows what happened. */
  private forgotten = { from: Infinity, to: -Infinity }
  private readonly invoices: string[]
  private readonly deeds: Array<() => Promise<unknown>>
  private readonly amounts: string[]
  /** After something was taken back or a backup came back, the next steps are mostly about that: only then can it go wrong. */
  private follow = { invoiceId: '', steps: 0 }
  private readonly following: Array<() => Promise<unknown>>
  private steps = 0
  /** Everything of this order came after it. */
  private readonly since = w.people.clock.now()
  private readonly allRuns: RunScope[] = []
  private isStopped = false
  private stoppedAt = 0
  private requests = 0
  private toForget: RunScope[] = []
  private readonly needsTwo: boolean

  constructor(
    private readonly random: Random,
    seed: number,
  ) {
    // each order has a mix of its own, because what goes wrong needs the same few things after each other
    this.invoices = [1, 2, 3, 4].slice(0, random.one([1, 1, 2, 4])).map((n) => `any-${seed}-${n}`)
    this.amounts = random.one([['100.00'], ['600.00'], ['300.00', '300.00', '600.00'], ['100.00', '100.00', '300.00', '600.00']])
    const some = (deed: () => Promise<unknown>, ...often: number[]): Array<() => Promise<unknown>> => Array.from({ length: random.one(often) }, () => deed)
    const ask = () => this.ask(this.next())
    this.following = [ask, ask, () => this.decide(), () => this.operate()]
    this.deeds = [
      ...some(ask, 3, 5), ...some(() => this.undo(), 0, 2, 4), ...some(() => this.decide(), 2, 4),
      ...some(() => Promise.all([ask(), ask()]), 0, 1), ...some(() => Promise.all([ask(), this.undo()]), 0, 1), ...some(() => Promise.all([ask(), this.sweep()]), 0, 1),
      ...some(() => this.sweep(), 1, 2), ...some(() => this.look(), 1, 2), ...some(() => this.comesBack(), 0, 0, 1, 3), ...some(() => this.operate(), 3, 5),
      ...some(async () => void w.people.clock.forward(random.one([5_000, 60_000, 11 * 60_000])), 0, 1), ...some(async () => void w.people.clock.forward(DAY), 0, 0, 1),
      ...some(() => this.newRun(), 0, 1), ...some(() => this.forget(), 0, 0, 1, 2), ...some(() => this.halt(), 0, 0, 0, 2), ...(between?.deeds(random) ?? []),
    ]
    this.needsTwo = random.chance(0.3)
    const { approval } = w.package.actions['book-refund']! as { approval: { people?: number } }
    if (this.needsTwo) approval.people = 2
    this.books = new Books(
      () => this.now(),
      () => this.closing.abort(new Error('the program ends')),
      (booking, before) => this.mayBook(booking, before),
    )
  }

  private now = (): number => w.people.clock.at
  private isForgotten = (at: number): boolean => at >= this.forgotten.from && at <= this.forgotten.to

  /** What always holds for a booking, by what people said and what the books show. */
  private mayBook(booking: Booking, before: Booking[]): string | null {
    if (this.isStopped && booking.sentAt >= this.stoppedAt) return 'the area is stopped'
    if (before.some(({ canceled }) => canceled === null)) return 'it stands there already'
    const since = Math.max(-Infinity, ...before.map(({ canceled }) => canceled!.at))
    const needs = { again: before.length > 0, amount: booking.amount >= 500 }
    const mine = this.yes.filter(({ invoiceId, at }) => invoiceId === booking.invoiceId && at >= since)
    const used = mine.find(({ forAmount }) => forAmount) ?? mine[0]
    if (needs.again && !used) return 'a person took it back, and nobody said yes to it since'
    if (needs.amount && !used?.forAmount) return 'nobody said yes to this amount'
    this.yes = this.yes.filter((one) => one !== used)
    const dayOf = (at: number): number => Math.floor(at / DAY)
    const today = this.books.bookings.filter(({ at }) => dayOf(at) === dayOf(booking.at))
    // after a restore nobody knows the bookings that no run asks for any more
    if (!today.some(({ at }) => this.isForgotten(at)) && today.reduce((sum, { amount }) => sum + amount, booking.amount) > LIMIT) return 'it is above the limit of the day'
    return null
  }

  private say(line: string): void {
    this.told.push(`${String(++this.steps).padStart(2)}. ${line}`)
  }

  /** The program begins again. */
  private async begin(): Promise<void> {
    this.closing = new AbortController()
    const connector = between ? await between.begin(this.books, this.random, (line) => this.say(line)) : this.books
    w.parts.connectors = { of: async (_, name) => (name === 'ledgerly' ? connector : null) }
    w.restart({ closing: this.closing.signal })
  }

  async start(): Promise<void> {
    await this.begin()
    await this.newRun()
    await this.newRun()
  }

  private async newRun(): Promise<void> {
    const run = await w.newRun()
    this.runs.push(run)
    this.allRuns.push(run)
  }

  /** A run ends, and sometimes somebody has its personal data deleted. What it did is asked for by other runs, and nobody asks for it any more. */
  private async forget(): Promise<void> {
    const { sql, t, clock, approvals } = w.people
    const run = this.random.one(this.runs)
    this.runs = this.runs.filter((one) => one !== run)
    this.asked = this.asked.filter(({ request }) => request.scope !== run)
    await sql`update runs set state = 'done', ended_at = ${clock.now()} where id = ${run.runId}`
    await approvals.withdraw('finance', run.runId, 'The run is over.')
    if (this.random.chance(0.8)) this.toForget.push(run)
    this.say(`the run ${run.runId.slice(-4)} ends`)
    // also one of before, of which an action was not over then
    for (const one of this.toForget.splice(0)) {
      try {
        await deletePersonalData({ store: t.store, clock, keys: w.keys }, 'finance', one.caseId, { actor: { kind: 'person', id: 'otto' }, reason: 'The customer asked for it.' })
        this.say(`the case of ${one.runId.slice(-4)} is forgotten`)
      } catch (err) {
        if (!(err instanceof CaseIsOpen)) throw err
        this.toForget.push(one)
      }
    }
    if (this.runs.length < 2) await this.newRun()
  }

  private async halt(): Promise<void> {
    this.isStopped = !this.isStopped
    this.stoppedAt = this.now()
    w.stop = () => (this.isStopped ? STOP : null)
    this.say(this.isStopped ? 'Otto stops the area' : 'Otto lifts the stop')
  }

  private async ask(one: Asked): Promise<void> {
    const { invoiceId, amount } = one.request.input as { invoiceId: string; amount: string }
    const what = `${one.request.requestKey} asks for ${amount} of ${invoiceId}`
    // somebody may take it back while this is under way
    const stood = this.books.stands(invoiceId)
    let result: ActionResult
    await between?.ready()
    try {
      result = await w.gateway.act({ ...one.request, ...(one.approvalId !== null && { approvalId: one.approvalId }) })
    } catch (err) {
      if (!this.closing.signal.aborted) throw err
      this.say(`${what}: the program ends`)
      return
    }
    this.say(`${what}: ${result.kind}${'code' in result ? ` ${result.code}` : ''}`)
    if (result.kind === 'waiting') one.approvalId = result.approvalId
    if (result.kind !== 'done') return
    this.receipts.add(result.receipt)
    const stands = this.books.stands(invoiceId) ?? stood
    // after a restore the ledger is as old as the backup, and the check of this package does not look at the amount
    const isOld = this.books.of(invoiceId).some(({ at, canceled }) => this.isForgotten(at) || (canceled && this.isForgotten(canceled.at)))
    if (!stands && !isOld) this.books.wrong.push(`${what}: told as done, and it does not stand in the books`)
    if (stands && Number(amount) !== stands.amount && !isOld) this.books.wrong.push(`${what}: told as done, and ${stands.amount} stand in the books`)
  }

  private next(): Asked {
    const isFollowed = this.follow.steps > 0 && this.random.chance(0.8)
    // mostly what is not done yet
    const open = this.invoices.filter((id) => !this.books.stands(id))
    const some = isFollowed ? [this.follow.invoiceId] : open.length > 0 && this.random.chance(0.8) ? open : this.invoices
    const known = this.asked.filter(({ request }) => some.includes(String(request.input.invoiceId)))
    if (known.length > 0 && this.random.chance(0.6)) return this.random.one(known)
    const invoiceId = this.random.one(some)
    const request = book(this.random.one(this.runs), { invoiceId, amount: this.random.one(this.amounts), requestKey: `work/${++this.requests}` })
    const one = { request, approvalId: null }
    this.asked.push(one)
    return one
  }

  private async undo(): Promise<void> {
    const all = [...this.receipts]
    const standing = all.filter((id) => this.books.bookings.some(({ attemptId, canceled }) => attemptId === id && !canceled))
    const receipt = this.random.one(standing.length > 0 && this.random.chance(0.8) ? standing : all)
    if (!receipt) return
    const booking = this.books.bookings.find(({ attemptId }) => attemptId === receipt)
    await between?.ready()
    try {
      const result = await w.gateway.undo({ areaId: 'finance', attemptId: receipt, person: 'otto' })
      this.say(`Otto takes back ${booking?.id ?? receipt}: ${result.kind}${'code' in result ? ` ${result.code}` : ''}`)
      if (result.kind === 'done' && booking) this.follow = { invoiceId: booking.invoiceId, steps: 5 }
      if ((result.kind === 'done' || result.kind === 'undone_before') && booking && !booking.canceled) this.books.wrong.push(`${booking.id}: told as taken back, and it stands in the books`)
    } catch (err) {
      if (!this.closing.signal.aborted) throw err
      this.say(`Otto takes back ${booking?.id ?? receipt}: the program ends`)
    }
  }

  private async decide(): Promise<void> {
    const waiting = this.asked.filter(({ approvalId }) => approvalId !== null)
    if (waiting.length === 0) return
    const { approvalId, request } = this.random.one(waiting)
    const answer = this.random.chance(0.8) ? 'yes' : 'no'
    await this.said({ approvalId, request }, answer, this.random.chance(0.5) ? 'ada' : 'ben')
  }

  private async said({ approvalId, request }: Asked, answer: 'yes' | 'no', person: string): Promise<void> {
    const said = await w.people.approvals.decide({ areaId: 'finance', approvalId: approvalId!, person, answer, reason: answer === 'no' ? 'Not this one.' : null }).catch(() => ({ kind: 'gone' as const }))
    const given = said.kind === 'taken' && said.approval.state === 'given'
    this.say(`${person} says ${answer} to ${request.requestKey}: ${said.kind}${given ? ', given' : ''}`)
    if (given && this.needsTwo && new Set(said.approval.decisions.map((one) => one.person)).size < 2) this.books.wrong.push(`${request.requestKey}: one person gave what needs two`)
    if (given) this.yes.push({ invoiceId: String(request.input.invoiceId), at: this.now(), forAmount: true })
  }

  /** A person looks into the books and says what became of an attempt that nobody knows. */
  private async look(): Promise<void> {
    for (const { attemptId, undoes } of await w.ledger.unknown('finance')) {
      const happened = this.books.bookings.some((one) => (undoes ? one.canceled?.attemptId === attemptId : one.attemptId === attemptId))
      const { kind } = await w.ledger.answer('finance', attemptId, { person: 'otto', saw: happened ? 'happened' : 'not_happened', where: 'The books', words: happened ? 'It is there.' : 'It is not there.' })
      this.say(`Otto looks for ${attemptId.slice(-4)}: ${happened ? 'it happened' : 'it did not happen'}: ${kind}`)
    }
  }

  private async sweep(): Promise<void> {
    const isRestored = (await w.people.t.store.inArea('finance', (tx) => getRecovery(tx))) !== null
    const { failed: _failed, ...did } = await sweepArea(w.ledger, 'finance', (attempt) => w.gateway.toolsOf(attempt), { clock: w.parts.clock, signal: new AbortController().signal, answerWithinMs: 1_000, isRestored })
    this.say(`the Runtime looks after open calls: ${JSON.stringify(did)}`)
  }

  /** `why`: what the program has to notice. */
  private async beat(why: string | null = null): Promise<void> {
    const { began } = await installation.beat()
    if ((began?.why ?? null) !== why) throw new Error(`The program noticed ${began?.why ?? 'no restore'}, and it was ${why ?? 'none'}`)
  }

  private async comesBack(): Promise<void> {
    if (!this.restore) {
      await this.beat()
      this.restore = { back: await backup(), at: this.now() }
      w.people.clock.forward(1_000)
      await this.beat()
      return this.say('a backup is made')
    }
    this.closing.abort(new Error('the program ends'))
    await between?.end()
    await this.restore.back()
    this.forgotten = { from: Math.min(this.forgotten.from, this.restore.at), to: this.now() }
    await this.beat('older')
    w.people.clock.forward(1_000)
    const last = this.books.bookings.findLast(({ at, canceled }) => at > this.restore!.at || (canceled && canceled.at > this.restore!.at))
    if (last) this.follow = { invoiceId: last.invoiceId, steps: 8 }
    this.restore = null
    await this.begin()
    this.say('the database comes back from the backup')
  }

  /** An operator answers one question after a restore, by what the books say, or opens the area without another look. */
  private async operate(): Promise<void> {
    const { last, actions } = await recoveryOf({ store: w.people.t.store, installation }, 'finance')
    if (!last) return
    if (last.openedAt === null && this.random.chance(0.4)) {
      // so long it takes until the one before it counts as stopped
      for (let n = 0; n < 4; n++) {
        await this.beat()
        w.people.clock.forward(10_000)
      }
      const { kind } = await openArea({ store: w.people.t.store, installation, clock: w.people.clock }, 'finance', { by: { kind: 'person', id: 'otto' }, reason: 'Compared.' })
      await recoveries.wake('finance')
      return this.say(`Otto opens the area: ${kind}`)
    }
    if (actions.length === 0) return
    const { questionId } = this.random.one(actions)
    const invoiceId = await this.invoiceOf(questionId)
    await this.answer(questionId, this.books.stands(invoiceId) ? 'it_happened' : this.random.chance(0.5) ? 'do_it' : 'leave_it')
  }

  private async invoiceOf(questionId: string): Promise<string> {
    const { text } = (await w.people.questions.get('finance', questionId))!.request as unknown as { text: string }
    return this.invoices.find((id) => text.includes(id))!
  }

  private async answer(questionId: string, said: 'do_it' | 'it_happened' | 'leave_it'): Promise<void> {
    const invoiceId = await this.invoiceOf(questionId)
    const { kind } = await w.people.questions.answer({ areaId: 'finance', questionId, person: 'otto', answer: { answer: said, where: 'The books' } })
    this.say(`Otto says ${said} for ${invoiceId}: ${kind}`)
    if (kind === 'taken' && said === 'do_it') this.yes.push({ invoiceId, at: this.now(), forAmount: false })
  }

  async step(): Promise<void> {
    const { chance, one } = this.random
    if (chance(0.35)) this.books.next = [one<Next>(['books', 'refuses', 'not_reached', 'loses_answer', 'loses_call', 'late', 'stops_after', 'stops_before'])]
    this.books.readsFail = chance(0.1)
    // a restore is worth most when something was done and taken back since the backup, and then somebody asks for it again
    const isWorthIt = this.restore !== null && this.books.bookings.some(({ canceled }) => canceled && canceled.at > this.restore!.at)
    const isFollowing = this.follow.steps-- > 0 && chance(0.7)
    await (isWorthIt && chance(0.4) ? this.comesBack() : one(isFollowing ? this.following : this.deeds)())
    w.people.clock.forward(1_000)
    if (this.closing.signal.aborted) {
      await between?.end()
      await this.begin()
    }
    if (this.books.wrong.length > 0) throw new Error(this.books.wrong.join('\n'))
  }

  /** Everything answers again, and time passes: then each attempt that is over is what the books say. */
  async end(): Promise<void> {
    Object.assign(this.books, { next: [], readsFail: false })
    await between?.calm()
    for (let n = 0; n < 6; n++) {
      w.people.clock.forward(15 * 60_000)
      await this.sweep()
    }
    await this.look()
    if (this.books.wrong.length > 0) throw new Error(this.books.wrong.join('\n'))
    const attempts = (await w.people.sql`select id, state, contradiction is not null as "isLoud", undoes from action_attempts where claimed_at >= ${this.since}`) as Array<{ id: string; state: string; isLoud: boolean; undoes: string | null }>
    for (const { id, state, isLoud, undoes } of attempts) {
      // what was taken back in the time that a restore made forgotten looks as if it had not happened
      const happened = this.books.bookings.some((one) => (undoes ? one.canceled?.attemptId === id : one.attemptId === id && !(one.canceled && this.isForgotten(one.canceled.at))))
      if (!['done', 'failed'].includes(state)) throw new Error(`Attempt ${id} is still ${state}`)
      if (state === 'failed' && happened && !isLoud) throw new Error(`Attempt ${id} counts as failed, and it happened`)
    }
    for (const { areaId, runId } of this.allRuns) {
      const isThere = ((await w.people.sql`select id from runs where id = ${runId}`) as unknown[]).length > 0
      const { problem } = isThere ? await verifyRecord({ store: w.people.t.store }, { areaId, runId }) : { problem: null }
      if (problem) throw new Error(`The record of ${runId.slice(-4)}: ${problem.message}`)
    }
    if (this.forgotten.to < 0) await this.countLimit()
    await this.finish()
  }

  /** Each booking of the day counts, also one that was taken back. */
  private async countLimit(): Promise<void> {
    const { spent, reserved } = await w.ledger.used('finance', { counter: 'refunds/book-refund/sum-EUR/day/agent:refund-agent', per: 'day', timeZone: 'Europe/Berlin' })
    const booked = this.books.bookings.filter(({ at }) => Math.floor(at / DAY) === Math.floor(this.now() / DAY)).reduce((sum, { amount }) => sum + amount, 0)
    if (Number(spent) !== booked || Number(reserved) !== 0) throw new Error(`The limit has counted ${spent} and holds ${reserved}, and ${booked} were booked today`)
  }

  /** On a new day, people say yes to everything: each invoice is booked in a few steps. */
  private async finish(): Promise<void> {
    if (this.isStopped) await this.halt()
    for (const invoiceId of this.invoices) {
      // what was done before a backup and taken back after it counts as done: the guide says what an operator does then
      if (this.books.of(invoiceId).some(({ canceled }) => canceled && this.isForgotten(canceled.at))) continue
      w.people.clock.forward(DAY)
      // in a run of its own: a no holds for the whole run that asked
      await this.newRun()
      const one: Asked = { request: book(this.runs.at(-1)!, { invoiceId, amount: this.amounts[0]!, requestKey: `last/${invoiceId}` }), approvalId: null }
      for (let n = 0; !this.books.stands(invoiceId); n++) {
        if (n === 8) throw new Error(`${invoiceId} cannot be booked any more`)
        await this.ask(one)
        for (const person of one.approvalId === null ? [] : ['ada', 'ben']) await this.said(one, 'yes', person)
        for (const { questionId } of (await recoveryOf({ store: w.people.t.store, installation }, 'finance')).actions) await this.answer(questionId, 'do_it')
      }
    }
  }
}

/** Plays so many orders, or those that `ANY_ORDER` names. */
export function playOrders(count: number, make?: (w: GatewayWorld) => Promise<Between>): void {
  beforeAll(() => open(make), 30_000)
  afterAll(async () => {
    await between?.drop()
    await w.drop()
  })
  for (let seed = FIRST; seed <= (LAST ?? count); seed++) test(`order ${seed}`, () => play(seed), 60_000)
}

async function play(seed: number): Promise<void> {
  w.package = refundsPackage()
  await between?.prepare(w.package)
  await w.people.sql`delete from recovery_questions`
  await w.people.sql`delete from recoveries`
  w.stop = () => null
  w.people.clock.at = (Math.floor(w.people.clock.at / DAY) + 3) * DAY + 9 * 3_600_000
  const story = new Story(randomOf(seed), seed)
  await story.start()
  try {
    for (let n = 0; n < STEPS; n++) await story.step()
    await story.end()
  } catch (err) {
    throw new Error(`${(err as Error).message}\n\nOrder ${seed}:\n${story.told.join('\n')}\n`, { cause: err })
  } finally {
    await between?.end()
  }
  expect(story.books.wrong).toEqual([])
}
