/** What a token that asks numbers makes of a question, without a model (src/data/reading.ts). Today is the first of January 2027, a Friday. */
import { describe, expect, it } from 'bun:test'
import { readWords } from '../src/data/reading'
import { madeUpNumber } from './support/company-map'

const TODAY = '2027-01-01'
const bare = { also: [], splits: [] }
const NUMBERS = [
  madeUpNumber(),
  madeUpNumber({ ...bare, id: 'orders', title: 'Orders' }),
  madeUpNumber({ ...bare, id: 'cost_per_order', title: 'Cost per order' }),
  madeUpNumber({ ...bare, id: 'goal', title: 'Turnover of 2026' }),
  madeUpNumber({ ...bare, id: 'active', title: 'Active customers', noDays: 'It is a state and has no day.' }),
]
/** `revenue 2026-12-01..2026-12-31 by customer.country`, or why not */
function read(question: string, today = TODAY): string {
  const said = readWords(question, NUMBERS, today)
  if ('why' in said) return `no ${said.why}${'words' in said ? ` ${said.words}` : ''}${'titles' in said ? ` ${said.titles.join(', ')}` : ''}`
  return [said.number.id, said.days && `${said.days.from}..${said.days.to}`, said.by.length > 0 && `by ${said.by.join(',')}`].filter(Boolean).join(' ')
}

describe('a number with a time and a split', () => {
  it.each([
    ['turnover of December by country', 'revenue 2026-12-01..2026-12-31 by customer.country'],
    ['Umsatz im Dezember nach Region', 'revenue 2026-12-01..2026-12-31 by customer.region'],
    ['Wie hoch ist der Umsatz im Dezember 2025?', 'revenue 2025-12-01..2025-12-31'],
    ['turnover', 'revenue'],
    ['TURNOVER.', 'revenue'],
    ['turnover 2026 by month', 'revenue 2026-01-01..2026-12-31 by month'],
    ['turnover 2026 by country', 'revenue 2026-01-01..2026-12-31 by customer.country'],
    ['turnover, December 2026, by country, month', 'revenue 2026-12-01..2026-12-31 by customer.country,month'],
    ['turnover by country and month of 2026', 'revenue 2026-01-01..2026-12-31 by customer.country,month'],
    ['December turnover', 'revenue 2026-12-01..2026-12-31'],
    ['show me the sales per month since October', 'revenue 2026-10-01..2027-01-01 by month'],
    ['sales from 2026-12-01 to 2026-12-15', 'revenue 2026-12-01..2026-12-15'],
    ['Umsatz vom 1.12.2026 bis zum 15.12.2026', 'revenue 2026-12-01..2026-12-15'],
    ['Umsatz von November bis Januar je Monat', 'revenue 2026-11-01..2027-01-31 by month'],
    ['orders in november and december', 'orders 2026-11-01..2026-12-31'],
    ['orders between march and may', 'orders 2026-03-01..2026-05-31'],
    ['orders in Q3', 'orders 2026-07-01..2026-09-30'],
    ['orders in the 3rd quarter of 2025 by week', 'orders 2025-07-01..2025-09-30 by week'],
    ['cost per order last month', 'cost_per_order 2026-12-01..2026-12-31'],
    ['orders this week', 'orders 2026-12-28..2027-01-03'],
    ['orders gestern', 'orders 2026-12-31..2026-12-31'],
    ['orders KW 50', 'orders 2026-12-07..2026-12-13'],
    ['what was the turnover of last year?', 'revenue 2026-01-01..2026-12-31'],
    ['active customers', 'active'],
  ])('%s', (question, means) => { expect(read(question)).toBe(means) })

  it('a name inside a longer one is not meant: nobody gets another number than the one that they named', () => {
    expect(read('turnover of 2026')).toBe('goal')
    expect(read('turnover of 2026 by country')).toBe('no split country')
    expect(read('orders by mayor')).toBe('no split mayor')
  })

  it('the day it is asked on decides what a month without a year is', () => {
    expect(read('orders in December', '2026-12-01')).toBe('orders 2026-12-01..2026-12-31')
    expect(read('orders in December', '2026-11-30')).toBe('orders 2025-12-01..2025-12-31')
    expect(read('orders yesterday', '2028-03-01')).toBe('orders 2028-02-29..2028-02-29')
    expect(read('orders KW 53', '2027-01-01')).toBe('orders 2026-12-28..2027-01-03')
  })
})

describe('what is not understood whole gets no number', () => {
  it.each([
    ['', 'no number '],
    ['profit of December', 'no number profit'],
    ['turnover and orders of December', 'no several Turnover, Orders'],
    ['turnover of France', 'no rest france'],
    ['turnover of December without Austria', 'no rest without austria'],
    ['turnover by colour', 'no split colour'],
    ['turnover by number', 'no private number'],
    ['active customers in May', 'no no_days'],
    ['active customers by month', 'no no_days'],
    ['orders in october and december', 'no times'],
    ['turnover December 2026 2025', 'no times'],
    ['turnover 2026-02-30', 'no times'],
    ['turnover from november 2026 to october 2026', 'no times'],
  ])('%s', (question, why) => { expect(read(question)).toBe(why) })

  it('a split that two fields are called is asked back, and its whole name is taken', () => {
    const two = [madeUpNumber({ splits: [{ by: 'customer.country', title: 'Country (Customer)', way: [], isPrivate: false }, { by: 'shop.country', title: 'Country (Shop)', way: [], isPrivate: false }] })]
    expect(readWords('turnover by country', two, TODAY)).toMatchObject({ why: 'split', words: 'country' })
    expect(readWords('turnover by country shop', two, TODAY)).toMatchObject({ by: ['shop.country'] })
    expect(readWords('turnover by shop.country', two, TODAY)).toMatchObject({ by: ['shop.country'] })
  })

  it('a platform that names no other words of a number still answers to its title', () => {
    const { also: _also, ...old } = madeUpNumber()
    expect(readWords('turnover by region', [old], TODAY)).toMatchObject({ by: ['customer.region'] })
    expect(readWords('sales', [old], TODAY)).toMatchObject({ why: 'number' })
  })

  it('a long question of nonsense is read at once', () => {
    const from = performance.now()
    readWords(`turnover ${'of the '.repeat(560)}`, NUMBERS, TODAY)
    readWords('from january to '.repeat(250), NUMBERS, TODAY)
    readWords('a '.repeat(2_000), NUMBERS, TODAY)
    expect(performance.now() - from).toBeLessThan(1_000)
  })
})
