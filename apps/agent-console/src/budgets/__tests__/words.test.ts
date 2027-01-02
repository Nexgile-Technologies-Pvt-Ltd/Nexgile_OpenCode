import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { amountIn, AT_END, barOf, type Budget, endIn, highestOf, levelOf, limitIn, nameOf, type Part, readAmount, shareSentences, stateOf, stoppedParts, stopSentences, waitingIn, whenGivenEnds, whenNext, writtenAmount } from '../words.ts'

const en = textsOf('en')
const de = textsOf('de')
const plain = (text: string): string => text.replace(/\u00a0/g, ' ')
const BERLIN = 'Europe/Berlin'

const part = (more: Partial<Part> = {}): Part => ({ subject: null, limit: '20', used: '0', guessed: '0', held: '0', isFull: false, hasNothingFree: false, roomAt: null, share: null, warnedAt: null, stoppedAt: null, waiting: 0, waitingSince: null, paused: 0, given: [], ...more })
const budget = (more: Partial<Budget> = {}): Budget => ({
  id: 'help-desk-day', for: 'agent', unit: null, package: 'desk', packageTitle: 'Service', agent: 'clerk', agentTitle: 'Help desk', whose: null, per: 'day', what: 'money', limit: '20.00', atEnd: 'wait', asks: 'starts', says: null, tell: null, timeZone: null, more: null, locked: false, twoPeople: false, rolls: false,
  start: '2026-12-27T23:00:00.000Z', end: '2026-12-28T23:00:00.000Z', all: part(), each: null, ...more,
})
const ofPeople = (parts: Part[], more: Partial<Budget> = {}): Budget => budget({ for: 'person', package: null, packageTitle: null, agent: null, agentTitle: null, all: null, each: { count: parts.length, limit: '5', those: parts, unnamed: 0 }, ...more })
const person = (name: string | null, more: Partial<Part> = {}): Part => part({ subject: { id: `id-of-${name}`, name }, limit: '5', ...more })

test('an amount has its unit, and a limit its time', () => {
  expect([amountIn(en, 'money', '1500'), amountIn(de, 'money', '1500'), amountIn(en, 'tokens', '30000'), amountIn(de, 'tokens', '30000'), amountIn(en, 'runs', '1'), amountIn(de, 'runs', '2')].map(plain)).toEqual(['USD 1,500.00', '1.500,00 USD', '30,000 tokens', '30.000 Tokens', '1 run', '2 Läufe'])
  expect((['day', 'week', 'month'] as const).map((per) => plain(limitIn(en, { what: 'money', per }, '20')))).toEqual(['USD 20.00 a day', 'USD 20.00 a week', 'USD 20.00 a month'])
  expect((['day', 'week', 'month'] as const).map((per) => limitIn(de, { what: 'runs', per }, '50'))).toEqual(['50 Läufe am Tag', '50 Läufe in der Woche', '50 Läufe im Monat'])
  expect((['hour', 'any_60_minutes', 'any_24_hours', 'any_7_days'] as const).map((per) => limitIn(en, { what: 'tokens', per }, '200000'))).toEqual(['200,000 tokens an hour', '200,000 tokens in any 60 minutes', '200,000 tokens in any 24 hours', '200,000 tokens in any 7 days'])
  expect((['hour', 'any_60_minutes', 'any_24_hours', 'any_7_days'] as const).map((per) => limitIn(de, { what: 'runs', per }, '2'))).toEqual(['2 Läufe in der Stunde', '2 Läufe in je 60 Minuten', '2 Läufe in je 24 Stunden', '2 Läufe in je 7 Tagen'])
})

test('each kind of budget has a name, with the id where no release in use has the package', () => {
  const none = { package: null, packageTitle: null, agent: null, agentTitle: null }
  expect(nameOf(en, budget(), 'Finance')).toBe('Agent Help desk')
  expect(nameOf(en, budget({ agentTitle: null }), 'Finance')).toBe('Agent clerk')
  expect(nameOf(en, budget({ for: 'package', packageTitle: null }), 'Finance')).toBe('Package desk')
  expect((['area', 'other_packages', 'person', 'access_key'] as const).map((whom) => nameOf(de, budget({ ...none, for: whom }), 'Finanzen'))).toEqual(['Bereich Finanzen', 'Alle anderen Pakete zusammen', 'Jede Person', 'Jeder Zugangsschlüssel'])
  expect((['Europe', null] as const).flatMap((unit) => [en, de].map((texts) => nameOf(texts, budget({ ...none, for: 'unit', unit }), 'Finance')))).toEqual(['Unit Europe, from Studio', 'Einheit Europe, aus Studio', 'The whole organisation, from Studio', 'Die ganze Organisation, aus Studio'])
  // one person or one key alone
  const olivia = { ...none, for: 'person', whose: { id: 'p-1', name: 'Olivia Owner' } } as const
  expect([en, de].map((texts) => nameOf(texts, budget(olivia), 'Finance'))).toEqual(['Person Olivia Owner', 'Person Olivia Owner'])
  expect([en, de].map((texts) => nameOf(texts, budget({ ...none, for: 'access_key', whose: { id: 'k-1', name: 'shop' } }), 'Finance'))).toEqual(['Access key “shop”', 'Zugangsschlüssel „shop“'])
  expect(nameOf(en, budget({ ...olivia, whose: { id: '0123456789', name: null } }), 'Finance')).toBe('Person Somebody or something with the number 01234567')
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
  // those whom the area does not name
  expect(say(ofPeople([], { each: { count: 3, limit: '5', those: [], unnamed: 3 } }))).toBe('3 people have used something')
  // whoever has used the most of their part, and not the most of all: one of them got more
  expect(say(ofPeople([person('Ada', { used: '6', limit: '100' }), person('Mia Member', { used: '1.55' })]))).toBe('highest: Mia Member USD 1.55')
  expect(say(ofPeople([person(null, { used: '1' })]))).toBe('highest: Somebody or something with the number id-of-nu USD 1.00')
  expect(plain(stateOf(de, budget({ all: part({ used: '17', warnedAt: '2026-12-26T10:00:00.000Z' }) }), BERLIN))).toBe('17,00 USD · gewarnt am 26. Dez.')
})

test('of a window that rolls it is said when there is room again, and of one that slows down or is closed what that means', () => {
  const NOW = Date.parse('2026-12-28T08:00:00Z')
  const rolling = (more: Partial<Part>, also: Partial<Budget> = {}): Budget => budget({ per: 'any_24_hours', what: 'runs', rolls: true, end: '2026-12-29T08:00:00.000Z', all: part({ limit: '600', used: '600', isFull: true, hasNothingFree: true, roomAt: '2026-12-28T09:14:00.000Z', ...more }), ...also })
  expect(stateOf(en, rolling({}), BERLIN, NOW)).toBe('600 runs · used up, room again at 10:14')
  expect(stateOf(de, rolling({ waiting: 2, paused: 1 }), BERLIN, NOW)).toBe('600 Läufe · 2 Läufe warten · 1 Lauf wartet mittendrin · aufgebraucht, wieder Platz um 10:14 Uhr')
  // the room comes on another day of the area
  expect(stateOf(en, rolling({ roomAt: '2026-12-28T23:05:00.000Z' }), BERLIN, NOW)).toBe('600 runs · used up, room again on 29 Dec at 00:05')
  const say = (one: Budget): string => stopSentences(en, one, stoppedParts(one), BERLIN, true, NOW).join(' ')
  expect(say(rolling({ waiting: 2, paused: 1 }))).toBe('2 runs wait. They begin by themselves at 10:14, or when you give more. 1 run at work waits before its next question to a model, and goes on by itself too.')
  expect(say(rolling({ waiting: 2 }, { atEnd: 'slow' }))).toBe('What comes goes one at a time. 2 runs wait. That ends at 10:14, or when you give more.')
  const closed = budget({ limit: '0', atEnd: 'refuse', says: 'Ask your lead.', all: part({ limit: '0', isFull: true, hasNothingFree: true }) })
  // somebody closed it on purpose, so nothing on the page asks to repair it
  expect(stoppedParts(closed)).toEqual([])
  expect(stopSentences(en, closed, [closed.all!], BERLIN, true, NOW)).toEqual(['It is closed: nothing begins.', 'It stays so until you give more.'])
  expect(plain(stateOf(en, closed, BERLIN, NOW))).toBe('USD 0.00')
})

test('the table says in a few words what happens at the limit, and whom it tells', () => {
  expect(AT_END.map((atEnd) => endIn(en, { atEnd, tell: null }))).toEqual(['one at a time', 'wait', 'refuse', 'only warn'])
  expect(AT_END.map((atEnd) => endIn(de, { atEnd, tell: null }))).toEqual(['einer nach dem anderen', 'warten', 'absagen', 'nur warnen'])
  const tell = { roles: ['administrator'], people: ['olivia@example.test'] }
  expect(AT_END.map((atEnd) => endIn(en, { atEnd, tell }))).toEqual(['one at a time', 'wait', 'refuse'].map((one) => `${one}, tell Administrator and olivia@example.test`).concat('tell Administrator and olivia@example.test'))
})

test('what was given for once says until when it is there', () => {
  const now = Date.parse('2026-12-28T08:00:00Z')
  expect(whenGivenEnds(en, budget(), { until: '2026-12-28T17:00:00.000Z' }, BERLIN, now)).toBe('18:00')
  expect(whenGivenEnds(en, budget(), { until: '2027-01-02T17:00:00.000Z' }, BERLIN, now)).toBe('2 Jan, 18:00')
  // without a time of its own it goes with the day that runs
  expect(whenGivenEnds(en, budget(), { until: null }, BERLIN, now)).toBe('29 Dec, 00:00')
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
  // nobody here gives more of a budget from Studio, also no administrator
  expect(say(budget({ for: 'unit', unit: 'Europe', all: part({ ...full, waiting: 2 }) }))).toBe('2 runs wait. They begin by themselves at 00:00, or when the limit is raised in Studio.')
  // one that only warns holds nobody back, and one with something free neither, unless a run waits that needs more than that
  expect(stoppedParts(budget({ all: part(full), atEnd: 'warn' }))).toEqual([])
  expect(stoppedParts(budget({ all: part({ used: '19' }) }))).toEqual([])
  expect(stoppedParts(budget({ all: part({ used: '18', held: '1', waiting: 1 }) }))).toHaveLength(1)
  // somebody has just given more: the runs begin now, and nothing is set aside that could hold them back
  expect(stoppedParts(budget({ all: part({ used: '20', limit: '25', waiting: 14 }) }))).toEqual([])
  const people = ofPeople([person('Ada', { ...full, waiting: 1 }), person('Mia', { used: '1' }), person('Otto', { ...full, waiting: 3 })])
  expect(stoppedParts(people).map(({ subject }) => subject!.name)).toEqual(['Otto', 'Ada'])
  expect(waitingIn(people)).toBe(4)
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
  // zero closes a limit, and nobody gives zero more of one
  expect((['money', 'tokens', 'runs'] as const).map((what) => readAmount(what, '0', { mayClose: true }))).toEqual(Array(3).fill({ ok: true, amount: '0' }))
  expect(readAmount('money', '0,00', { mayClose: true })).toEqual({ ok: true, amount: '0' })
  expect(readAmount('money', '-0', { mayClose: true })).toEqual({ ok: false, problem: 'wrong' })
  // what the page writes into the field, it reads as the same
  for (const limit of ['20', '20.00', '1.125', '0.000001', '1500']) for (const language of ['en', 'de'] as const) expect(Number(read('money', writtenAmount(language, limit)))).toBe(Number(limit))
})

test('of a limit that Studio divides, the page says what this Runtime may use of it by itself', () => {
  const share = { limit: '40', used: '12.5', runtimes: 3, grows: false }
  const ofUnit = (more: Partial<Part>, rest: Partial<Budget> = {}): Budget => budget({ for: 'unit', unit: 'Europe', limit: '100', per: 'any_24_hours', all: part({ limit: '100', used: '60', share, ...more }), ...rest })
  const say = (texts: typeof en, one: Budget): string => plain(shareSentences(texts, one, one.all!).join(' '))
  expect(say(en, ofUnit({}))).toBe('3 Runtimes use it together. This one may use USD 40.00 of it without asking anybody (40 %), also when it does not reach Studio. It has used USD 12.50.')
  expect(say(de, ofUnit({}))).toContain('Diese hier darf davon 40,00 USD verbrauchen')
  // used up: others can spare something, or nobody can
  const full = { ...share, used: '40' }
  expect(say(en, ofUnit({ share: { ...full, grows: true }, hasNothingFree: true }))).toEndWith('That share is used up. The others need less, so this Runtime gets more in a moment.')
  expect(say(en, ofUnit({ share: full, isFull: true, hasNothingFree: true }))).toEndWith('That share is used up, and nobody else has something to spare now.')
  // the bar is not full, so the words below it do not say that the whole is
  expect(plain(stateOf(en, ofUnit({ share: full, isFull: true, roomAt: '2026-12-28T09:14:00.000Z' }), BERLIN, Date.parse('2026-12-28T08:00:00Z')))).toBe('USD 60.00 · the share of this Runtime is used up, room again at 10:14')
  // the only one, one that is closed, and a budget of the area: nothing to say
  expect([ofUnit({ share: { ...share, runtimes: 1 } }), ofUnit({ limit: '0', share: { ...share, limit: '0' } }), budget()].map((one) => shareSentences(en, one, one.all!))).toEqual([[], [], []])
})
