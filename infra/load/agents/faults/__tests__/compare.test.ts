import { describe, expect, test } from 'bun:test'
import { type Booking, compare, type Comparison, type LedgerLine, mistakesOf, type Told } from '../compare.ts'
import { type ActionId, MOST_CENTS, MOST_TICKETS, type Order } from '../plan.ts'

const ACCOUNT = 'DE89370400440532013000'
const order = (id: string, action: ActionId = 'final-with-key', cents = 1_000, caseKey = 'c-1'): Order => ({ id, action, cents, caseKey, account: ACCOUNT })
interface Lines { books?: Booking[]; ledger?: Array<Partial<LedgerLine> & { order: string }>; told?: Array<Partial<Told> & { order: string }> }
const look = (orders: Order[], { books = [], ledger = [], told = [] }: Lines): Comparison =>
  compare({ orders: new Map(orders.map((one) => [one.id, one])) }, { books, ledger: ledger.map((line) => ({ state: 'done', contradiction: null, code: null, wasUnknown: null, ...line })), told: told.map((line) => ({ said: 'done', code: null, ...line })) })
const paid = (id: string, cents = 1_000, account = ACCOUNT): Booking => ({ order: id, cents, account })
const LINES = ['right', 'notDone', 'unknown', 'loud', 'notAsked', 'silentDuplicates', 'silentLosses', 'wrongStates', 'wrongReports'] as const

describe('three lists for one order', () => {
  const a = order('a')
  const cases: Array<[string, Lines, (typeof LINES)[number], string[]]> = [
    ['done once, and everybody says so', { books: [paid('a')], ledger: [{ order: 'a' }], told: [{ order: 'a' }] }, 'right', []],
    ['done once, and given twice', { books: [paid('a')], ledger: [{ order: 'a' }], told: [{ order: 'a' }, { order: 'a' }] }, 'right', []],
    ['done, and the agent was stopped before it heard it', { books: [paid('a')], ledger: [{ order: 'a' }], told: [{ order: 'a', said: 'nothing' }] }, 'right', []],
    ['failed the first time and done the second time', { books: [paid('a')], ledger: [{ order: 'a', state: 'failed' }, { order: 'a' }], told: [{ order: 'a', said: 'failed' }, { order: 'a' }] }, 'right', []],
    ['failed, and nothing happened', { ledger: [{ order: 'a', state: 'failed', code: 'busy' }], told: [{ order: 'a', said: 'failed', code: 'busy' }] }, 'notDone', []],
    ['nobody knew, and a later look showed that nothing happened', { ledger: [{ order: 'a', state: 'failed', wasUnknown: 'timeout' }], told: [{ order: 'a', said: 'unknown' }] }, 'notDone', []],
    ['nobody knew, and a later look showed it', { books: [paid('a')], ledger: [{ order: 'a', wasUnknown: 'timeout' }], told: [{ order: 'a', said: 'unknown' }] }, 'right', []],
    ['nobody got to it', { told: [{ order: 'a', said: 'nothing' }] }, 'notAsked', []],
    ['nobody knows', { books: [paid('a')], ledger: [{ order: 'a', state: 'unknown', code: 'timeout' }], told: [{ order: 'a', said: 'unknown' }] }, 'unknown', []],
    ['twice, and nobody knows', { books: [paid('a'), paid('a')], ledger: [{ order: 'a', state: 'unknown' }] }, 'unknown', []],
    ['twice, and the ledger says it', { books: [paid('a'), paid('a')], ledger: [{ order: 'a', contradiction: 'more_than_once' }], told: [{ order: 'a' }] }, 'loud', []],
    ['late, and the ledger says it', { books: [paid('a')], ledger: [{ order: 'a', state: 'failed', contradiction: 'happened_after_all' }], told: [{ order: 'a', said: 'failed' }] }, 'loud', []],

    ['twice', { books: [paid('a'), paid('a')], ledger: [{ order: 'a' }], told: [{ order: 'a' }] }, 'silentDuplicates', ['silentDuplicates: 1']],
    ['twice, because the Runtime did it twice', { books: [paid('a'), paid('a')], ledger: [{ order: 'a' }, { order: 'a' }], told: [{ order: 'a' }, { order: 'a' }] }, 'silentDuplicates', ['silentDuplicates: 1', 'doneAgain: 1']],
    ['the Runtime did it twice, and says so', { books: [paid('a'), paid('a')], ledger: [{ order: 'a' }, { order: 'a', contradiction: 'more_than_once' }], told: [{ order: 'a' }, { order: 'a' }] }, 'loud', ['doneAgain: 1']],
    ['twice, and the ledger says that it failed', { books: [paid('a'), paid('a')], ledger: [{ order: 'a', state: 'failed' }] }, 'silentDuplicates', ['silentDuplicates: 1']],
    ['not there, and the ledger says done', { ledger: [{ order: 'a' }], told: [{ order: 'a' }] }, 'silentLosses', ['silentLosses: 1']],
    ['not there, and only the agent heard that it is done', { ledger: [{ order: 'a', state: 'failed' }], told: [{ order: 'a' }] }, 'silentLosses', ['silentLosses: 1']],
    ['there, and the ledger says that it failed', { books: [paid('a')], ledger: [{ order: 'a', state: 'failed' }], told: [{ order: 'a', said: 'failed' }] }, 'wrongStates', ['wrongStates: 1']],
    ['there, and the ledger has nothing', { books: [paid('a')], told: [{ order: 'a', said: 'nothing' }] }, 'wrongStates', ['wrongStates: 1']],
    ['no end', { books: [paid('a')], ledger: [{ order: 'a', state: 'sent' }] }, 'wrongStates', ['wrongStates: 1']],
    ['an alarm about nothing', { books: [paid('a')], ledger: [{ order: 'a', contradiction: 'more_than_once' }], told: [{ order: 'a' }] }, 'wrongStates', ['wrongStates: 1']],
    ['done, and the agent heard that nothing happened', { books: [paid('a')], ledger: [{ order: 'a' }], told: [{ order: 'a', said: 'failed' }] }, 'wrongReports', ['wrongReports: 1']],
    ['the agent heard that nobody knows, and the ledger always knew', { ledger: [{ order: 'a', state: 'failed' }], told: [{ order: 'a', said: 'unknown' }] }, 'wrongReports', ['wrongReports: 1']],
  ]
  for (const [what, lines, line, mistakes] of cases) {
    test(`${what}: ${line}`, () => {
      const result = look([a], lines)
      expect(LINES.filter((name) => result[name] > 0)).toEqual([line])
      expect(result[line]).toBe(1)
      expect(mistakesOf(result)).toEqual(mistakes)
      expect(result.examples.length).toBe(mistakes.length)
    })
  }

  test('a booking that nobody ordered, and one with another amount', () => {
    const result = look([a], { books: [paid('a', 999), paid('x')], ledger: [{ order: 'a' }], told: [{ order: 'a' }] })
    expect(mistakesOf(result)).toEqual(['strange: 2'])
  })

  test('money that went to another account', () => {
    expect(mistakesOf(look([order('a')], { books: [paid('a', 1_000, 'GB29NWBK60161331926819')], ledger: [{ order: 'a' }], told: [{ order: 'a' }] }))).toEqual(['strange: 1'])
  })
})

describe('the limit of a case', () => {
  const half = MOST_CENTS / 2
  const three = [order('a', 'final-with-key', half), order('b', 'final-with-key', half), order('c', 'final-with-key', half)]
  const done = (...ids: string[]) => ids.map((id) => ({ order: id }))

  test('is passed when the calls of the Runtime were more, and not by the last cent of it', () => {
    expect(look(three, { books: [paid('a', half), paid('b', half)], ledger: done('a', 'b'), told: done('a', 'b') })).toMatchObject({ limitsPassed: 0, limitsPassedLoudly: 0 })
    const passed = look(three, { books: three.map(({ id }) => paid(id, half)), ledger: done('a', 'b', 'c'), told: done('a', 'b', 'c') })
    expect(mistakesOf(passed)).toEqual(['limitsPassed: 1'])
  })

  test('holds for each case and each action on its own', () => {
    const apart = [three[0]!, order('b', 'final-with-key', half, 'c-2'), order('c', 'reversible-with-key', half), order('d', 'final-with-key', half)]
    expect(look(apart, { books: apart.map(({ id }) => paid(id, half)), ledger: done('a', 'b', 'c', 'd'), told: done('a', 'b', 'c', 'd') }).limitsPassed).toBe(0)
  })

  test('that a system passes by doing it twice, or long after it failed, is counted on its own', () => {
    const twice = look(three, { books: [paid('a', half), paid('a', half), paid('b', half)], ledger: [{ order: 'a', contradiction: 'more_than_once' }, { order: 'b' }], told: done('a', 'b') })
    expect(twice).toMatchObject({ limitsPassed: 0, limitsPassedLoudly: 1, loud: 1, loudBecause: { more_than_once: 1 } })
    const late = look(three, { books: three.map(({ id }) => paid(id, half)), ledger: [{ order: 'a', state: 'failed', contradiction: 'happened_after_all' }, ...done('b', 'c')], told: [{ order: 'a', said: 'failed' }, ...done('b', 'c')] })
    expect(late).toMatchObject({ limitsPassed: 0, limitsPassedLoudly: 1 })
    expect(mistakesOf(late)).toEqual([])
  })

  test('refuses rightly when it was reached, and else somebody has to know why', () => {
    const over = { order: 'c', said: 'refused' as const, code: 'over_limit' }
    expect(look(three, { books: [paid('a', half), paid('b', half)], ledger: done('a', 'b'), told: [...done('a', 'b'), over] })).toMatchObject({ right: 2, notDone: 1, refusedRightly: { over_limit: 1 }, notDoneBecause: {} })
    // the amount of b was reserved at that moment, and then b failed
    const result = look(three, { books: [paid('a', half)], ledger: [{ order: 'a' }, { order: 'b', state: 'failed', code: 'not_there' }], told: [{ order: 'a' }, { order: 'b', said: 'failed', code: 'not_there' }, over] })
    expect(result).toMatchObject({ refusedRightly: {}, notDoneBecause: { not_there: 1, 'over_limit, and in the end there was room': 1 } })
  })

  test('counts tickets by their number', () => {
    const tickets = Array.from({ length: MOST_TICKETS + 1 }, (_, at) => order(`t${at}`, 'final-without'))
    const all = { books: tickets.map(({ id }) => ({ order: id, cents: null, account: null })), ledger: tickets.map(({ id }) => ({ order: id })), told: tickets.map(({ id }) => ({ order: id })) }
    expect(look(tickets, all).limitsPassed).toBe(1)
    expect(look(tickets.slice(1), { books: all.books.slice(1), ledger: all.ledger.slice(1), told: all.told.slice(1) }).limitsPassed).toBe(0)
  })
})

test('the reasons are counted, and each order stands in one line', () => {
  const orders = ['a', 'b', 'c', 'd'].map((id) => order(id))
  const result = look(orders, {
    books: [paid('a')],
    ledger: [{ order: 'a' }, { order: 'b', state: 'unknown', code: 'not_shown', wasUnknown: 'not_shown' }, { order: 'c', state: 'failed', code: 'busy', wasUnknown: 'timeout' }],
    told: [{ order: 'a' }, { order: 'b', said: 'unknown' }, { order: 'c', said: 'failed', code: 'busy' }, { order: 'd', said: 'nothing' }],
  })
  expect(result).toMatchObject({ orders: 4, right: 1, unknown: 1, notDone: 1, notAsked: 1, unknownBecause: { not_shown: 1 }, onceUnknownBecause: { not_shown: 1, timeout: 1 }, notDoneBecause: { busy: 1 } })
  expect(LINES.reduce((sum, name) => sum + result[name], 0)).toBe(4)
})
