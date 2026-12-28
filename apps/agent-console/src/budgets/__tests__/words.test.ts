import { expect, test } from 'bun:test'
import type { BudgetTold } from '../../api/client.ts'
import { textsOf } from '../../i18n/all.ts'
import { amountIn, barOf, type Budget, highestOf, levelOf, limitIn, nameOf, type Part, readAmount, stateOf, stoppedParts, stopSentences, toldSentence, waitingIn, whenNext, writtenAmount } from '../words.ts'

const en = textsOf('en')
const de = textsOf('de')
const plain = (text: string): string => text.replace(/\u00a0/g, ' ')
const BERLIN = 'Europe/Berlin'

const part = (more: Partial<Part> = {}): Part => ({ subject: null, limit: '20', used: '0', guessed: '0', held: '0', isFull: false, hasNothingFree: false, warnedAt: null, stoppedAt: null, waiting: 0, waitingSince: null, given: [], ...more })
const budget = (more: Partial<Budget> = {}): Budget => ({
  id: 'help-desk-day', for: 'agent', package: 'desk', packageTitle: 'Service', agent: 'clerk', agentTitle: 'Help desk', per: 'day', what: 'money', limit: '20.00', atEnd: 'wait', locked: false, twoPeople: false,
  start: '2026-12-27T23:00:00.000Z', end: '2026-12-28T23:00:00.000Z', all: part(), each: null, ...more,
})
const ofPeople = (parts: Part[], more: Partial<Budget> = {}): Budget => budget({ for: 'person', package: null, packageTitle: null, agent: null, agentTitle: null, all: null, each: { count: parts.length, limit: '5', those: parts }, ...more })
const person = (name: string | null, more: Partial<Part> = {}): Part => part({ subject: { id: `id-of-${name}`, name }, limit: '5', ...more })

test('an amount has its unit, and a limit its time', () => {
  expect([amountIn(en, 'money', '1500'), amountIn(de, 'money', '1500'), amountIn(en, 'tokens', '30000'), amountIn(de, 'tokens', '30000'), amountIn(en, 'runs', '1'), amountIn(de, 'runs', '2')].map(plain)).toEqual(['USD 1,500.00', '1.500,00 USD', '30,000 tokens', '30.000 Tokens', '1 run', '2 Läufe'])
  expect((['day', 'week', 'month'] as const).map((per) => plain(limitIn(en, { what: 'money', per }, '20')))).toEqual(['USD 20.00 a day', 'USD 20.00 a week', 'USD 20.00 a month'])
  expect((['day', 'week', 'month'] as const).map((per) => limitIn(de, { what: 'runs', per }, '50'))).toEqual(['50 Läufe am Tag', '50 Läufe in der Woche', '50 Läufe im Monat'])
})

test('each kind of budget has a name, with the id where no release in use has the package', () => {
  const none = { package: null, packageTitle: null, agent: null, agentTitle: null }
  expect(nameOf(en, budget(), 'Finance')).toBe('Agent Help desk')
  expect(nameOf(en, budget({ agentTitle: null }), 'Finance')).toBe('Agent clerk')
  expect(nameOf(en, budget({ for: 'package', packageTitle: null }), 'Finance')).toBe('Package desk')
  expect((['area', 'other_packages', 'person', 'access_key'] as const).map((whom) => nameOf(de, budget({ ...none, for: whom }), 'Finanzen'))).toEqual(['Bereich Finanzen', 'Alle anderen Pakete zusammen', 'Jede Person', 'Jeder Zugangsschlüssel'])
  // what a package or a person calls itself cannot turn the line around
  expect(nameOf(en, budget({ agentTitle: 'Help\u202Eksed <b>' }), 'Finance')).not.toContain('\u202E')
})

test('below the bar stands what is used, what is set aside, and what came of it', () => {
  const say = (one: Budget) => plain(stateOf(en, one, BERLIN))
  expect(say(budget({ all: part({ used: '4.2' }) }))).toBe('USD 4.20')
  expect(say(budget({ all: part({ used: '4.2', held: '3' }) }))).toBe('USD 4.20 · USD 3.00 set aside')
  expect(say(budget({ all: part({ used: '17', warnedAt: '2026-12-26T23:30:00.000Z' }) }))).toBe('USD 17.00 · warned on 27 Dec')
  expect(say(budget({ all: part({ used: '20', isFull: true, warnedAt: '2026-12-26T10:00:00.000Z' }) }))).toBe('USD 20.00 · used up')
  expect(say(budget({ all: part({ used: '20', isFull: true, waiting: 14 }) }))).toBe('USD 20.00 · 14 runs wait')
  expect(say(ofPeople([]))).toBe('nothing used yet')
  // whoever has used the most of their part, and not the most of all: one of them got more
  expect(say(ofPeople([person('Ada', { used: '6', limit: '100' }), person('Mia Member', { used: '1.55' })]))).toBe('highest: Mia Member USD 1.55')
  expect(say(ofPeople([person(null, { used: '1' })]))).toBe('highest: Somebody or something with the number id-of-nu USD 1.00')
  expect(plain(stateOf(de, budget({ all: part({ used: '17', warnedAt: '2026-12-26T10:00:00.000Z' }) }), BERLIN))).toBe('17,00 USD · gewarnt am 26. Dez.')
})

test('the bar is never longer than its place, and says from 80 % on that it comes to its end', () => {
  expect(barOf({ used: '5', held: '5', limit: '20' })).toEqual({ used: 25, held: 25 })
  expect(barOf({ used: '19', held: '5', limit: '20' })).toEqual({ used: 95, held: 5 })
  expect(barOf({ used: '25', held: '0', limit: '20' })).toEqual({ used: 100, held: 0 })
  expect([levelOf(part({ used: '15.99' })), levelOf(part({ used: '16' })), levelOf(part({ used: '20', isFull: true }))]).toEqual(['free', 'near', 'full'])
  expect(highestOf(budget())).toEqual(part())
})

test('the next day begins at midnight of the area, also where the clock then shows another hour', () => {
  expect(whenNext(en, budget(), BERLIN)).toBe('at 00:00')
  expect(whenNext(de, budget(), BERLIN)).toBe('um 00:00 Uhr')
  expect(whenNext(en, budget({ per: 'month', end: '2026-12-31T23:00:00.000Z' }), BERLIN)).toBe('on 1 Jan at 00:00')
  expect(whenNext(de, budget({ per: 'week', end: '2027-01-03T23:00:00.000Z' }), BERLIN)).toBe('am 4. Jan. um 00:00 Uhr')
  // in Santiago the clocks go forward at midnight, so this day begins at one
  expect(whenNext(en, budget({ end: '2027-09-05T04:00:00.000Z' }), 'America/Santiago')).toBe('at 01:00')
})

test('the card says what happens to whoever comes, and who can end it', () => {
  const say = (one: Budget, isYours = true) => stopSentences(en, one, stoppedParts(one), BERLIN, isYours).join(' ')
  const full = { used: '20', isFull: true, hasNothingFree: true }
  expect(say(budget({ all: part({ ...full, waiting: 14 }) }))).toBe('14 runs wait. They begin by themselves at 00:00, or when you give more.')
  expect(say(budget({ all: part({ ...full, waiting: 1 }) }), false)).toBe('1 run waits. It begins by itself at 00:00, or when an administrator gives more.')
  expect(say(budget({ all: part(full) }))).toBe('New runs wait. They begin by themselves at 00:00, or when you give more.')
  expect(say(budget({ all: part(full), atEnd: 'refuse' }))).toBe('New runs are not started. That ends at 00:00, or when you give more.')
  expect(say(budget({ all: part({ used: '18', held: '2', hasNothingFree: true, waiting: 2 }) }))).toBe('What is left is set aside for runs at work, and is free again when they need less. 2 runs wait. They begin by themselves at 00:00, or when you give more.')
  // one that only warns holds nobody back, and one with something free neither, unless a run waits that needs more than that
  expect(stoppedParts(budget({ all: part(full), atEnd: 'warn' }))).toEqual([])
  expect(stoppedParts(budget({ all: part({ used: '19' }) }))).toEqual([])
  expect(stoppedParts(budget({ all: part({ used: '19', waiting: 1 }) }))).toHaveLength(1)
  const people = ofPeople([person('Ada', { ...full, waiting: 1 }), person('Mia', { used: '1' }), person('Otto', { ...full, waiting: 3 })])
  expect(stoppedParts(people).map(({ subject }) => subject!.name)).toEqual(['Otto', 'Ada'])
  expect(waitingIn(people)).toBe(4)
})

test('whoever starts a run reads whose budget it is and until when, and no amount', () => {
  const told = (more: Partial<BudgetTold> = {}): BudgetTold => ({ for: 'agent', package: 'desk', agent: 'clerk', per: 'day', until: '2026-12-28T23:00:00.000Z', isHeld: false, message: 'In English', ...more })
  const say = (texts: typeof en, one: BudgetTold, does: 'waits' | 'refused', isTheirs = false) => toldSentence(texts, one, { does, isTheirs, moment: () => 'MOMENT' })
  expect(say(en, told(), 'waits')).toBe('The budget of the agent “clerk” for today is used up. The run begins by itself on MOMENT, or when an administrator gives more.')
  expect(say(en, told({ isHeld: true }), 'waits')).toBe('The budget of the agent “clerk” for today has nothing free now: the rest is set aside for runs that are at work. The run begins by itself as soon as something is free.')
  expect(say(en, told({ for: 'package', per: 'month' }), 'refused')).toBe('The budget of the package “desk” for this month is used up. Start it again on MOMENT or later, or ask an administrator to give more.')
  expect(say(en, told({ for: 'person' }), 'refused', true)).toStartWith('Your budget for today is used up.')
  expect(say(en, told({ for: 'person' }), 'refused')).toStartWith('The budget of the person of this run for today is used up.')
  expect(say(de, told({ for: 'other_packages', per: 'week' }), 'refused')).toBe('Das gemeinsame Budget aller anderen Pakete für diese Woche ist aufgebraucht. Starten Sie ihn am MOMENT oder später noch einmal, oder bitten Sie einen Administrator, mehr zu geben.')
  for (const texts of [en, de]) for (const whom of ['area', 'package', 'other_packages', 'agent', 'person', 'access_key'] as const) for (const isHeld of [true, false]) for (const does of ['waits', 'refused'] as const) expect(say(texts, told({ for: whom, isHeld }), does)).not.toMatch(/\{\{|undefined|USD|\d/)
})

test('an amount is read as people write it, and asked again when it can be read in two ways', () => {
  const read = (what: 'money' | 'tokens' | 'runs', text: string) => {
    const found = readAmount(what, text)
    return found.ok ? found.amount : found.problem
  }
  expect(['20', '20.5', '20,50', ' 0.000001 ', '999999.99', '1 500'].map((text) => read('money', text))).toEqual(['20', '20.5', '20.50', '0.000001', '999999.99', '1500'])
  expect(['1.500', '1,500'].map((text) => read('money', text))).toEqual(['unclear', 'unclear'])
  expect(['0', '0,00', '-5', '1000000', '20 USD', '1e3', '0.0000001', '1,500.00', '007'].map((text) => read('money', text))).toEqual(Array(9).fill('wrong'))
  expect(['', '  '].map((text) => read('money', text))).toEqual(['missing', 'missing'])
  expect(['30000', '30.000', '30,000', '30 000', '1,000,000'].map((text) => read('tokens', text))).toEqual(['30000', '30000', '30000', '30000', '1000000'])
  expect(['0', '1.5', '30.00', '1,000.000', '9999999999999'].map((text) => read('tokens', text))).toEqual(Array(5).fill('wrong'))
  expect([read('runs', '1000000000'), read('runs', '1000000001')]).toEqual(['1000000000', 'wrong'])
  // what the page writes into the field, it reads as the same
  for (const limit of ['20', '20.00', '1.125', '0.000001', '1500']) for (const language of ['en', 'de'] as const) expect(Number(read('money', writtenAmount(language, limit)))).toBe(Number(limit))
})
