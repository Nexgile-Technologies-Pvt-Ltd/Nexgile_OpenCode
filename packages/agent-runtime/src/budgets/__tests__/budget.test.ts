import { describe, expect, test } from 'bun:test'
import { dayAfter } from '../../ledger/window.ts'
import { asksCalls, type Budget, type Budgets, budgetSchema, type BudgetStop, isForEach, limitOfBudget, packagesOf, sentenceOf, subjectOf, toldOf, whatOf, windowOfBudget } from '../budget.ts'

const ZONES = ['Europe/Berlin', 'UTC', 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland', 'America/St_Johns'] as const

const problemsOf = (value: unknown): string[] => {
  const read = budgetSchema.safeParse(value)
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
}

describe('the time of a budget', () => {
  test('a day, a week and a month at one moment in six time zones', () => {
    // in the evening of New Year's Eve in Berlin: a Friday there, and Saturday, the first of January, in the east of it
    const at = new Date('2027-12-31T19:00:00Z')
    const spans = (per: Budget['per']) => ZONES.map((zone) => {
      const { from, to, start, end } = windowOfBudget(per, at, zone)
      return `${from} to ${to}: ${start.toISOString().slice(0, 16)} to ${end.toISOString().slice(0, 16)}`
    })
    expect(spans('day')).toEqual([
      '2027-12-31 to 2027-12-31: 2027-12-30T23:00 to 2027-12-31T23:00', '2027-12-31 to 2027-12-31: 2027-12-31T00:00 to 2028-01-01T00:00', '2027-12-31 to 2027-12-31: 2027-12-31T05:00 to 2028-01-01T05:00',
      '2028-01-01 to 2028-01-01: 2027-12-31T18:30 to 2028-01-01T18:30', '2028-01-01 to 2028-01-01: 2027-12-31T11:00 to 2028-01-01T11:00', '2027-12-31 to 2027-12-31: 2027-12-31T03:30 to 2028-01-01T03:30',
    ])
    expect(spans('week')).toEqual([
      '2027-12-27 to 2028-01-02: 2027-12-26T23:00 to 2028-01-02T23:00', '2027-12-27 to 2028-01-02: 2027-12-27T00:00 to 2028-01-03T00:00', '2027-12-27 to 2028-01-02: 2027-12-27T05:00 to 2028-01-03T05:00',
      '2027-12-27 to 2028-01-02: 2027-12-26T18:30 to 2028-01-02T18:30', '2027-12-27 to 2028-01-02: 2027-12-26T11:00 to 2028-01-02T11:00', '2027-12-27 to 2028-01-02: 2027-12-27T03:30 to 2028-01-03T03:30',
    ])
    expect(spans('month')).toEqual([
      '2027-12-01 to 2027-12-31: 2027-11-30T23:00 to 2027-12-31T23:00', '2027-12-01 to 2027-12-31: 2027-12-01T00:00 to 2028-01-01T00:00', '2027-12-01 to 2027-12-31: 2027-12-01T05:00 to 2028-01-01T05:00',
      '2028-01-01 to 2028-01-31: 2027-12-31T18:30 to 2028-01-31T18:30', '2028-01-01 to 2028-01-31: 2027-12-31T11:00 to 2028-01-31T11:00', '2027-12-01 to 2027-12-31: 2027-12-01T03:30 to 2028-01-01T03:30',
    ])
  })

  test('over two years one follows the other without a gap, and each month has all of its days', () => {
    for (const zone of ZONES)
      for (const per of ['day', 'week', 'month'] as const) {
        let window = windowOfBudget(per, new Date('2027-01-15T12:00:00Z'), zone)
        while (window.from < '2029-01-01') {
          const last = windowOfBudget(per, new Date(window.end.getTime() - 1), zone)
          expect(last).toEqual(window)
          const next = windowOfBudget(per, window.end, zone)
          expect([zone, next.from, next.start]).toEqual([zone, dayAfter(window.to, 1), window.end])
          if (per === 'month') expect(next.from.endsWith('-01')).toBe(true)
          window = next
        }
      }
  })

  test('a day on which the clocks change has 23 or 25 hours, and a budget for it is one budget', () => {
    const hours = (day: string, zone: string): number => {
      const { from, to, start, end } = windowOfBudget('day', new Date(`${day}T12:00:00Z`), zone)
      expect([from, to]).toEqual([day, day])
      return (end.getTime() - start.getTime()) / 3_600_000
    }
    expect([hours('2027-03-28', 'Europe/Berlin'), hours('2027-10-31', 'Europe/Berlin'), hours('2027-03-14', 'America/New_York'), hours('2027-11-07', 'America/New_York'), hours('2027-03-28', 'Asia/Kolkata')]).toEqual([23, 25, 23, 25, 24])
    // the hour that exists twice is in one and the same day
    expect(['2027-10-31T00:30:00Z', '2027-10-31T01:30:00Z'].map((at) => windowOfBudget('day', new Date(at), 'Europe/Berlin').key)).toEqual(['day:2027-10-31', 'day:2027-10-31'])
  })
})

describe('what stands in the settings', () => {
  test('a budget has one limit, and names a package or an agent when it is for one', () => {
    expect([{ for: 'area', per: 'day', money: '20', atEnd: 'wait' }, { for: 'agent', package: 'help-desk', agent: 'triage', per: 'month', tokens: 5_000_000, atEnd: 'warn' }, { for: 'person', per: 'week', runs: 20, atEnd: 'refuse' }].map(problemsOf)).toEqual([[], [], []])
    expect(problemsOf({ for: 'area', per: 'day', atEnd: 'wait' })).toEqual([': says no limit: write one of "money", "tokens" and "runs"'])
    expect(problemsOf({ for: 'area', per: 'day', money: '20', runs: 5, atEnd: 'wait' })).toEqual(['runs: has one limit: write only one of "money", "tokens" and "runs", and a second budget for another one'])
    expect(problemsOf({ for: 'package', per: 'day', runs: 5, atEnd: 'wait' })).toEqual(['package: is missing'])
    expect(problemsOf({ for: 'agent', package: 'help-desk', per: 'day', runs: 5, atEnd: 'wait' })).toEqual(['agent: is missing'])
    expect(problemsOf({ for: 'person', package: 'help-desk', per: 'day', runs: 5, atEnd: 'wait' })).toEqual(['package: belongs only to a budget for a package or an agent'])
  })

  test('an amount is written as an amount', () => {
    for (const money of ['-1', '1e3', '1,5', '', ' 20', '20 USD', '1000000', '0.0000001', 'NaN', 20, null]) expect([money, problemsOf({ for: 'area', per: 'day', money, atEnd: 'wait' }).length]).toEqual([money, 1])
    for (const money of ['0.000001', '20', '20.5', '999999.99']) expect([money, problemsOf({ for: 'area', per: 'day', money, atEnd: 'wait' })]).toEqual([money, []])
    for (const runs of [-1, 1.5, '5', Number.NaN, 1e12]) expect([runs, problemsOf({ for: 'area', per: 'day', runs, atEnd: 'wait' }).length]).toEqual([runs, 1])
    expect(problemsOf({ for: 'area', per: 'year', runs: 1, atEnd: 'stop', colour: 'red' }).length).toBe(3)
  })

  test('zero closes, and only with a reason that people read', () => {
    for (const none of [{ money: '0' }, { money: '0.00' }, { tokens: 0 }, { runs: 0 }]) {
      expect(problemsOf({ for: 'area', per: 'day', ...none, atEnd: 'refuse', says: 'Closed until the audit is over.' })).toEqual([])
      expect(problemsOf({ for: 'area', per: 'day', ...none, atEnd: 'refuse' })).toEqual(['says: is missing: a budget of zero closes, and people read here why'])
      for (const atEnd of ['warn', 'slow', 'wait']) expect(problemsOf({ for: 'area', per: 'day', ...none, atEnd, says: 'Closed.' })).toEqual(['atEnd: has to be "refuse": a budget of zero closes'])
    }
  })

  test('an hour and windows that roll, one at a time, and a sentence of its own', () => {
    for (const per of ['hour', 'any_60_minutes', 'any_24_hours', 'any_7_days']) for (const atEnd of ['warn', 'slow', 'wait', 'refuse']) for (const asks of [undefined, 'starts', 'calls']) expect(problemsOf({ for: 'area', per, tokens: 5, atEnd, asks })).toEqual([])
    expect(problemsOf({ for: 'area', per: 'any_30_minutes', tokens: 5, atEnd: 'wait' }).length).toBe(1)
    expect(problemsOf({ for: 'area', per: 'day', tokens: 5, atEnd: 'wait', says: 'x'.repeat(200) })).toEqual([])
    expect(problemsOf({ for: 'area', per: 'day', tokens: 5, atEnd: 'wait', says: 'x'.repeat(201) })).toEqual(['says: has more than 200 characters'])
    expect(problemsOf({ for: 'area', per: 'day', tokens: 5, atEnd: 'wait', says: '  ' })).toEqual(['says: says nothing'])
  })

  test('when it is asked: one of before only at starts, the new ones before each call too', () => {
    for (const per of ['day', 'week', 'month'] as const) {
      expect([per, asksCalls({ per, atEnd: 'wait' }), asksCalls({ per, atEnd: 'refuse' }), asksCalls({ per, atEnd: 'slow' }), asksCalls({ per, atEnd: 'wait', asks: 'calls' })]).toEqual([per, false, false, true, true])
    }
    for (const per of ['hour', 'any_60_minutes', 'any_24_hours', 'any_7_days'] as const) {
      expect([per, asksCalls({ per, atEnd: 'wait' }), asksCalls({ per, atEnd: 'wait', asks: 'starts' }), asksCalls({ per, atEnd: 'warn' }), asksCalls({ per, atEnd: 'warn', asks: 'calls' }), asksCalls({ per, atEnd: 'wait', runs: 5 })]).toEqual([per, true, false, false, false, false])
    }
  })

  test('what it counts and how much', () => {
    const all: Budget[] = [{ for: 'area', per: 'day', money: '20.50', atEnd: 'wait' }, { for: 'area', per: 'day', tokens: 7, atEnd: 'wait' }, { for: 'area', per: 'day', runs: 8, atEnd: 'wait' }]
    expect(all.map((one) => [whatOf(one), limitOfBudget(one)])).toEqual([['money', '20.50'], ['tokens', '7'], ['runs', '8']])
  })
})

test('for whom a run counts', () => {
  const day = { per: 'day', runs: 1, atEnd: 'wait' } as const
  const budgets: Budgets = {
    all: { for: 'area', ...day }, desk: { for: 'package', package: 'help-desk', ...day }, 'refund-month': { for: 'package', package: 'refund', ...day, per: 'month' }, rest: { for: 'other_packages', ...day },
    triage: { for: 'agent', package: 'help-desk', agent: 'triage', ...day }, 'each-person': { for: 'person', ...day }, 'each-key': { for: 'access_key', ...day },
  }
  const subjects = (run: Parameters<typeof subjectOf>[2]) => Object.fromEntries(Object.entries(budgets).flatMap(([id, budget]) => {
    const subject = subjectOf(budget, budgets, run)
    return subject === null ? [] : [[id, subject]]
  }))
  expect(subjects({ package: 'help-desk', agents: ['triage', 'writer'], personId: 'mia', accessKey: null })).toEqual({ all: '', desk: 'help-desk', triage: 'help-desk/triage', 'each-person': 'mia' })
  // a package that has only a budget for a month shares the one for a day with all others, and so does a copy under a new name
  expect(subjects({ package: 'refund', agents: ['triage'], personId: null, accessKey: 'key-1' })).toEqual({ all: '', 'refund-month': 'refund', rest: '', 'each-key': 'key-1' })
  expect(subjects({ package: 'help-desk-2', agents: ['triage'], personId: null, accessKey: null })).toEqual({ all: '', rest: '' })
  expect([packagesOf(budgets, 'day'), packagesOf(budgets, 'month'), packagesOf(budgets, 'week')]).toEqual([['help-desk'], ['refund'], []])
})

test('one person or one key with a budget of their own is not held by the one for each of them of the same length and unit', () => {
  const [day, own] = [{ per: 'day', runs: 1, atEnd: 'wait' }, { per: 'day', runs: 50, atEnd: 'wait' }] as const
  const budgets: Budgets = { each: { for: 'person', ...day }, 'each-hour': { for: 'person', ...day, per: 'hour' }, 'each-money': { for: 'person', per: 'day', money: '5', atEnd: 'wait' }, mia: { for: 'person', person: 'mia', ...own }, keys: { for: 'access_key', ...day }, shop: { for: 'access_key', key: 'shop', ...own } }
  const of = (personId: string | null, accessKey: string | null) => Object.entries(budgets).flatMap(([id, budget]) => (subjectOf(budget, budgets, { package: 'orders', agents: [], personId, accessKey }) === null ? [] : [id]))
  expect(of('mia', null)).toEqual(['each-hour', 'each-money', 'mia'])
  expect(of('tom', null)).toEqual(['each', 'each-hour', 'each-money'])
  expect([of(null, 'shop'), of(null, 'other'), of(null, null)]).toEqual([['shop'], ['keys'], []])
  expect(Object.values(budgets).map((one) => isForEach(one))).toEqual([true, true, true, false, true, false])
  expect(problemsOf({ for: 'area', person: 'mia', ...day })).toEqual(['person: belongs only to a budget with "for: person"'])
  expect(problemsOf({ for: 'person', key: 'shop', ...day })).toEqual(['key: belongs only to a budget with "for: access_key"'])
  expect([problemsOf({ for: 'person', person: 'mia', ...day }), problemsOf({ for: 'access_key', key: 'shop', ...day })]).toEqual([[], []])
})

describe('the sentence', () => {
  const stop: BudgetStop = { budget: 'desk', for: 'package', package: 'help-desk', subject: 'help-desk', per: 'day', what: 'money', limit: '20', used: '20', held: '0', until: '2027-01-04T23:00:00.000Z', at: '2027-01-04T13:12:00.000Z' }
  test('says which budget, and from when on it goes on, in the time zone of the area', () => {
    expect(sentenceOf(stop, { timeZone: 'Europe/Berlin', does: 'waits' })).toBe('The budget of the package "help-desk" for today is used up. This run waits. It begins by itself on 2027-01-05 at 00:00 (Europe/Berlin), or when an administrator gives more.')
    expect(sentenceOf(stop, { timeZone: 'Europe/Berlin', does: 'refused' })).toBe('The budget of the package "help-desk" for today is used up. New runs can begin on 2027-01-05 at 00:00 (Europe/Berlin), or when an administrator gives more.')
    expect(sentenceOf({ ...stop, used: '17' }, { timeZone: 'Europe/Berlin', does: 'waits' })).toBe('The budget of the package "help-desk" for today has nothing free at the moment: the rest is set aside for runs that are at work. This run waits and begins by itself.')
    const mine: BudgetStop = { ...stop, for: 'person', per: 'month', package: undefined, until: '2027-01-31T23:00:00.000Z' }
    expect(sentenceOf(mine, { timeZone: 'Europe/Berlin', does: 'refused', isTheirs: true })).toBe('Your budget for this month is used up. New runs can begin on 2027-02-01 at 00:00 (Europe/Berlin), or when an administrator gives more.')
  })

  test('tells whoever starts a run no amount, and not whose budget it is', () => {
    const person: BudgetStop = { ...stop, for: 'person', subject: 'person-77', limit: '31.25', used: '30.5', held: '0.75' }
    const told = toldOf(person, { timeZone: 'UTC', does: 'refused', isTheirs: false })
    expect(Object.keys(told).sort()).toEqual(['for', 'isHeld', 'message', 'package', 'per', 'until'])
    expect(JSON.stringify(told)).not.toMatch(/31\.25|30\.5|0\.75|person-77/)
  })
})
