/**
 * What the ledger says and counts is what the bank did, in random orders of everything that can come between: several requests for one invoice
 * at the same moment, lost and late answers, processes that stop at each point, a bank that cannot be read for hours, and people who look and
 * may be wrong. After some days without trouble, each booking has to be counted once, and each surprise needs an entry for the operators.
 *
 * Each order has a number. To repeat one: `ANY_ORDER=17 bun run test:platform ledger/__tests__/any-order`; to try more: `ANY_ORDER=1000-2000`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Claim, Clock, LimitUse } from '../../contracts/index.ts'
import { type Random, randomFrom } from '../../testing/random.ts'
import { carryOut, sweepArea } from '../resolve.ts'
import type { LedgerAttempt } from '../types.ts'
import { Bank, type Fault } from './bank.ts'
import { HOUR, ledgerWorld, type LedgerWorld, limit, MINUTE, refund } from './db.ts'

const [FIRST = 1, LAST = process.env.ANY_ORDER ? FIRST : 60] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)
const STEPS = 30
const FAULTS: Fault[] = ['none', 'none', 'lost_answer', 'late', 'error_500', 'refuses', 'refuses_attempt', 'down']
const AMOUNTS = ['300.00', '300.00', '250.50', '0.10']

let w: LedgerWorld
let clock: Clock
beforeAll(async () => {
  w = await ledgerWorld()
  // waiting moves the clock, and lets the others go on
  clock = {
    now: w.clock.now,
    async waitUntil(time, signal) {
      signal?.throwIfAborted()
      await Bun.sleep(0)
      w.clock.at = Math.max(w.clock.at, time.getTime())
    },
  }
})
afterAll(() => w?.drop())

/** One bank with three invoices, and what happens to them. */
class Order {
  readonly happened: string[] = []
  readonly invoices: string[]
  private readonly random: Random
  private readonly bank: Bank
  private readonly calls = new Map<string, number>()
  private readonly perDay = limit('0', { max: '1000.00' })
  private readonly perCase = limit('0', { max: '700.00', per: 'case' })
  private readonly base = refund()

  constructor(private readonly number: number) {
    this.random = randomFrom(number)
    this.bank = new Bank(clock, this.knowsKeys)
    this.invoices = ['a', 'b', 'c'].map((one) => `inv-${number}-${one}`)
    const { call } = this.bank.tools
    this.bank.tools.call = (attempt, signal) => {
      const times = (this.calls.get(attempt.attemptId) ?? 0) + 1
      this.calls.set(attempt.attemptId, times)
      // a system never says of an attempt that did something that none of its calls did
      if (times > 1 && this.bank.faults[0] === 'refuses_attempt') this.bank.faults[0] = 'refuses'
      return call(attempt, signal)
    }
  }

  private get knowsKeys(): boolean {
    return this.number % 2 === 0
  }

  async play(): Promise<void> {
    const { random, bank } = this
    for (let step = 0; step < STEPS; step++) {
      const some = random.below(100)
      if (some < 45) await this.requests(step)
      else if (some < 60) await this.sweep()
      else if (some < 80) await this.pass(random.pick([1_000, 40_000, 6 * MINUTE, 40 * MINUTE, 3 * HOUR, 25 * HOUR]))
      else if (some < 86) this.happened.push(`the bank can${(bank.isBlind = !bank.isBlind) ? 'not' : ''} be read`)
      else await this.person()
    }
    bank.isBlind = false
    await this.pass(120 * HOUR)
    // what was still unknown when the bank could not be read for days waits for a person
    for (const attempt of await this.unknown()) await this.answer(attempt, bank.booked(attempt) > 0)
    await this.pass(48 * HOUR)
  }

  private async requests(step: number): Promise<void> {
    const { random, bank } = this
    bank.faults = Array.from({ length: random.below(4) }, () => random.pick(FAULTS))
    bank.lateBy = random.pick([5_000, 2 * MINUTE, 20 * MINUTE])
    const says = `[${bank.faults}], late by ${bank.lateBy / 1000} s: `
    const one = random.pick(this.invoices)
    const work = Array.from({ length: random.pick([1, 1, 1, 2, 3]) }, (_, index) =>
      this.request(random.below(4) > 0 ? one : random.pick(this.invoices), random.pick(AMOUNTS), `refund/${step}/${index}`, random.pick(['', '', '', '', '', '', 'stops', 'stops sent', 'stops called', 'stops answered', 'given back'])))
    this.happened.push(says + (await Promise.all(work)).join('; '))
    bank.faults = []
  }

  /** `how`: the process comes to its end, or stops before that. */
  private async request(invoiceId: string, amount: string, requestKey: string, how: string): Promise<string> {
    const { bank } = this
    const limits: LimitUse[] = [{ ...this.perDay, amount }, ...(this.random.below(2) === 0 ? [{ ...this.perCase, amount }] : [])]
    const claim: Claim = { ...this.base, actionId: this.actionId, key: [invoiceId], requestKey, input: { invoiceId, amount }, keyIsSent: this.knowsKeys, limits }
    const says = (what: string) => `${invoiceId} ${amount} ${what}`
    const claimed = await w.ledger.claim(claim)
    if (claimed.kind !== 'claimed' && claimed.kind !== 'exists') return says(claimed.kind)
    const attempt = claimed.attempt as LedgerAttempt
    if ((attempt.state !== 'claimed' && attempt.state !== 'sent') || how === 'stops') return says(`${claimed.kind} ${attempt.state} ${how}`)
    if (how === 'given back') return says(`${how}, ${(await w.ledger.giveBack('finance', attempt.attemptId, { code: 'stopped', message: 'A person stopped it.' })).state}`)
    if (how === '' || attempt.state === 'sent') return says(`${claimed.kind}, ${(await carryOut(w.ledger, attempt, bank.tools, this.options())).state}`)

    const sent = await w.ledger.send('finance', attempt.attemptId, { answerWithinMs: 30_000, seen: attempt.sent }).catch(() => null)
    if (sent === null) return says('another one was faster')
    const answer = how === 'stops sent' ? null : await bank.tools.call(sent, new AbortController().signal).catch(() => null)
    if (answer && how === 'stops answered') await w.ledger.saw('finance', sent.attemptId, answer, 'answer')
    return says(how)
  }

  /** The clockwork looks every minute. Here it does so in each minute in which something is due. */
  private async pass(ms: number): Promise<void> {
    this.happened.push(`${ms / 1000} s later`)
    for (const until = w.clock.at + ms; w.clock.at < until; await this.sweep()) {
      const [due] = (await w.sql`
        select min(case when state = 'claimed' then claimed_at + interval '10 minutes' else look_at end) as at from action_attempts where state = 'claimed' or look_at is not null`) as [{ at: Date | null }]
      w.clock.at = Math.min(until, Math.max(due.at?.getTime() ?? until, w.clock.at) + MINUTE)
    }
  }

  private async sweep(): Promise<void> {
    const { looked, neverSent, failed, ...rest } = await sweepArea(w.ledger, 'finance', async () => this.bank.tools, { ...this.options(), patienceMs: 0 })
    expect(failed).toBe(0)
    if (looked + neverSent > 0) this.happened.push(`a round of looks: ${JSON.stringify({ looked, neverSent, ...rest })}`)
  }

  private async person(): Promise<void> {
    const { random, bank } = this
    const unknown = await this.unknown()
    if (unknown.length === 0) return
    const attempt = random.pick(unknown)
    if (random.below(4) === 0) {
      this.happened.push(`ada cannot tell of ${attempt.key[0]}`)
      return void (await w.ledger.cannotTell('finance', attempt.attemptId, { person: 'ada', where: 'the list', words: 'I am not sure.' }))
    }
    // in every third order, some are wrong
    await this.answer(attempt, bank.booked(attempt) > 0 !== (this.number % 3 === 0 && random.below(3) === 0))
  }

  private async answer(attempt: LedgerAttempt, isThere: boolean): Promise<void> {
    this.happened.push(`ada says that ${attempt.key[0]} is ${isThere ? '' : 'not '}there`)
    await w.ledger.answer('finance', attempt.attemptId, { person: 'ada', saw: isThere ? 'happened' : 'not_happened', where: 'the list', words: 'So it is.' })
  }

  /** Everything that does not fit. */
  async problems(): Promise<string[]> {
    const rows = (await w.sql`
      select a.key_fields ->> 0 as invoice, a.state, a.contradiction ->> 'kind' as entry, r.state as counted, r.times
      from action_attempts a join limit_reservations r on r.area_id = a.area_id and r.attempt_id = a.id join limit_counters c on c.area_id = r.area_id and c.id = r.counter_id
      where a.action = ${this.actionId} and c.limit_id = ${this.perDay.counter} order by a.id`) as Array<{ invoice: string; state: string; entry: string | null; counted: string; times: number }>
    const problems: string[] = []
    for (const invoice of this.invoices) {
      const attempts = rows.filter((row) => row.invoice === invoice)
      const booked = this.bank.refunds.filter((one) => one.invoice === invoice).length
      const counted = attempts.reduce((sum, { counted, times }) => sum + (counted === 'spent' ? times : 0), 0)
      const done = attempts.filter(({ state }) => state === 'done').length
      const entries = attempts.flatMap(({ entry }) => entry ?? [])
      const isWrong = (what: string) => problems.push(`${invoice}: ${what}. ${JSON.stringify({ booked, attempts })}`)
      if (attempts.some(({ state, counted }) => (state !== 'done' && state !== 'failed') || counted === 'reserved')) isWrong('it is not over')
      // a person said that it happened: the state and the money stay as they said, and the operators hear that the bank shows nothing
      if (counted !== booked && !entries.includes('did_not_happen')) isWrong(`the limit counts ${counted}`)
      if (booked > 1 && this.knowsKeys) isWrong('booked more than once although the bank knows the key')
      if (booked > 1 && entries.length === 0) isWrong('booked more than once, and nobody hears it')
      if (done > 1) isWrong('two attempts did it')
      if (booked > 0 !== done > 0 && entries.length === 0) isWrong('the state is wrong, and nobody hears it')
    }
    const counters = (await w.sql`
      select c.window, c.reserved = coalesce(sum(r.amount) filter (where r.state = 'reserved'), 0) and c.spent = coalesce(sum(r.amount * r.times) filter (where r.state = 'spent'), 0) as fits
      from limit_counters c left join limit_reservations r on r.area_id = c.area_id and r.counter_id = c.id
      where c.limit_id in (${this.perDay.counter}, ${this.perCase.counter}) group by c.area_id, c.id`) as Array<{ window: string; fits: boolean }>
    for (const { window, fits } of counters) if (!fits) problems.push(`the counter of ${window} is not the sum of its amounts`)
    return problems
  }

  private get actionId(): string {
    return `refund-${this.number}`
  }

  private unknown = async (): Promise<LedgerAttempt[]> => (await w.ledger.unknown('finance')).filter(({ actionId }) => actionId === this.actionId)
  private options = () => ({ clock, signal: new AbortController().signal, answerWithinMs: 30_000 })
}

test(`${LAST - FIRST + 1} random orders: in the end the ledger says and counts what the bank did`, async () => {
  for (let number = FIRST; number <= LAST; number++) {
    const order = new Order(number)
    await order.play()
    const problems = await order.problems()
    expect({ number, problems, happened: problems.length > 0 ? order.happened : [] }).toEqual({ number, problems: [], happened: [] })
  }
}, 60_000 + 1_000 * (LAST - FIRST))
