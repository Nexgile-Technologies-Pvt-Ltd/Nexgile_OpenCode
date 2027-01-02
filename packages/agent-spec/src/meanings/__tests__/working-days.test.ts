/** `working_days_between` in the numbers of a company: what it becomes in a source, by which word it counts, and where it may not stand. */
import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { PackageNumber } from '../../schema/index.ts'
import { type SaidDays, USUAL_DAYS } from '../../working-days/index.ts'
import { checkMeanings } from '../../places/meanings.ts'
import { checkNumber, checkRows, countsWorkingDays } from '../index.ts'
import { read } from '../../asked/__tests__/world.ts'

const pkg = fixture('sales')
const order = pkg.objects.order!
const BERLIN: SaidDays = { id: 'working-day', title: 'Working day', ...USUAL_DAYS, holidays: 'de-be' }
const SHOP: SaidDays = { id: 'shop-day', title: 'Day in the shop', ...USUAL_DAYS, week: ['tue', 'wed'] }
const TEXT = { none: '"mon tue wed thu fri; -; -"', berlin: '"mon tue wed thu fri; de-be; -"', shop: '"tue wed; -; -"' }
const number = (formula: string, more: Partial<PackageNumber> = {}) => ({ title: 'Time to ship', formula, ...more })
const check = (one: ReturnType<typeof number>, said?: readonly SaidDays[]) => { const { formula, where, knownWhere, days, problems } = checkNumber(one, order, said); return { formula: read(formula), where: read(where), known: read(knownWhere), days: days.map((day) => day?.id ?? null), problems: problems.filter(({ severity }) => severity === 'error').map(({ path, message }) => `${path.join('.')}: ${message}`) } }

describe('a number that counts working days', () => {
  test('a source works out the numbers of its days by the one word of the map, and by Monday to Friday where there is none', () => {
    const shipping = number('average(working_days_between(order_day, shipped_day))')
    expect(check(shipping, [BERLIN])).toEqual({ formula: `average((working_day_of(shipped_day, ${TEXT.berlin}) - working_day_of(order_day, ${TEXT.berlin})))`, where: '-', known: '-', days: ['working-day'], problems: [] })
    expect(check(shipping, [])).toMatchObject({ formula: expect.stringContaining(TEXT.none), days: [null], problems: [] })
    // whoever passes no words hears nothing wrong, and gets nothing that a source can work out
    expect(check(shipping)).toMatchObject({ formula: 'average(working_days_between(order_day, shipped_day))', days: [], problems: [] })
  })

  test('in its conditions, and up to a fixed day, whose number the program works out', () => {
    expect(check(number('count()', { where: 'working_days_between(order_day, shipped_day) <= 2' }), [BERLIN])).toMatchObject({ where: expect.stringMatching(/^\(\(working_day_of\(shipped_day, .*\) - working_day_of\(order_day, .*\)\) <= 2\)$/), days: ['working-day'], problems: [] })
    expect(check(number('count(working_days_between(order_day, shipped_day) <= 2) / count()'), [BERLIN]).problems).toEqual([])
    expect(check(number('sum(working_days_between(2027-01-04, order_day))'), []).formula).toBe(`sum((working_day_of(order_day, ${TEXT.none}) - 33136))`)
    expect(check(number('sum(working_days_between(order_day, today()))'), []).formula).toContain(`working_day_of(today(), ${TEXT.none})`)
  })

  test('two words that do not agree: the number names one', () => {
    const open = check(number('average(working_days_between(order_day, shipped_day))'), [BERLIN, SHOP])
    expect([open.formula, open.problems.length, open.problems[0]]).toEqual(['-', 1, expect.stringContaining('The map has more than one kind of working days: "Working day" (')])
    expect(check(number('average(working_days_between(order_day, shipped_day, "Day in the shop"))'), [BERLIN, SHOP])).toMatchObject({ formula: expect.stringContaining(TEXT.shop), days: ['shop-day'], problems: [] })
    expect(check(number('average(working_days_between(order_day, shipped_day, "Bank day"))'), [BERLIN, SHOP]).problems[0]).toContain('"Bank day" is none of the working days of the map.')
  })

  test('a third value that is no title, and a column that is no day', () => {
    for (const [formula, why] of [
      ['average(working_days_between(order_day, shipped_day, 5))', 'Write working_days_between(start, end)'], ['average(working_days_between(order_day, shipped_day, "A", "B"))', 'Write working_days_between(start, end)'],
      ['average(working_days_between(order_day, region))', 'this is a text. Write a date without quotes'], ['average(working_days_between(order_day))', 'working_days_between'], ['working_days_between(order_day, shipped_day)', 'is no function of a formula'],
    ] as const) expect([formula, check(number(formula), [BERLIN]).problems[0]]).toEqual([formula, expect.stringContaining(why)])
  })

  test('who sees which rows never hangs on it', () => {
    expect(checkRows('working_days_between(order_day, shipped_day) <= 2', order).errors[0]?.message).toContain('"working_days_between" is not possible in a condition over rows.')
    expect(checkRows('working_days_between(order_day, shipped_day) <= 2', order, { isNumber: true }).errors).toEqual([])
  })

  test('whoever asks the map for its words asks only when a number counts by them', () => {
    expect([number('count()'), number('average(working_days_between(a, b))'), number('count()', { where: 'working_days_between(a, b) > 1' }), number('count()', { where: 'days_between(a, b) > 1' })].map(countsWorkingDays)).toEqual([false, true, true, false])
  })
})

test('the check of a package knows the words of its map, also those that nobody has approved yet', () => {
  const word = (title: string, working_days: object, state = 'draft') => ({ title, working_days, state }) as never
  const shipping = { ...Object.values(pkg.numbers)[0]!, id: 'time-to-ship', object: 'order', formula: 'average(working_days_between(order_day, shipped_day))', where: undefined, known: undefined, day: undefined, unit: 'days' } as never
  const problems = (words: object) => checkMeanings({ ...pkg, numbers: { 'time-to-ship': shipping }, words } as never).filter(({ severity }) => severity === 'error').map(({ message }) => message)
  expect(problems({})).toEqual([])
  expect(problems({ a: word('Working day', { holidays: 'de-be' }), b: word('Day in the shop', { week: ['sat'] }, 'outdated') })).toEqual([])
  expect(problems({ a: word('Working day', { holidays: 'de-be' }), b: word('Day in the shop', { week: ['sat'] }) })).toEqual([expect.stringContaining('The map has more than one kind of working days')])
})
