/** What the history of a schedule and the page of a run say about tries, in both languages (STP-5, #2173). */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { triesSoon } from '../soon.ts'
import { askedWords, endWords, openWords, refusedWords, type Series, type Try, toneOfTry, tryWords } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const NOW = Date.parse('2027-01-12T03:00:00Z')
const clock = (at: string): string => at.slice(11, 16)
const one = (number: number, part: Partial<Try> = {}): Try => ({ number, runId: `r${number}`, plannedAt: `2027-01-12T0${number}:00:00Z`, startedAt: null, endedAt: null, state: 'done', how: 'clock', by: null, failed: null, ...part })
const failed = (as: NonNullable<Try['failed']>['as'], part: Partial<NonNullable<Try['failed']>> = {}): Partial<Try> => ({ state: 'failed', failed: { as, code: null, step: null, stepTitle: null, system: null, ...part } })
const series = (part: Partial<Series>): Series => ({ id: 'r1', plannedAt: '2027-01-12T01:00:00Z', state: 'done', why: null, times: 3, begins: 'unchanged', notAfter: null, tries: [one(1)], next: null, then: [], outside: null, by: null, ...part })

test('one try: what became of it, why it failed, and who began it', () => {
  const say = (part: Partial<Try>) => [en, de].map((texts) => tryWords(texts, one(1, part)))
  expect(say({})).toEqual(['done', 'fertig'])
  expect(say(failed('away', { system: 'bank', stepTitle: 'Read the account', step: 'read' }))).toEqual(['failed · bank was away', 'fehlgeschlagen · bank war nicht erreichbar'])
  expect(say(failed('other', { stepTitle: 'Book', step: 'book' }))).toEqual(['failed at “Book”', 'fehlgeschlagen bei „Book“'])
  // a step of a release that nobody can read any more has its word alone
  expect(say(failed('time_up', { step: 'book' }))[0]).toBe('failed · the time was up at “book”')
  expect(say(failed('other'))[0]).toBe('failed')
  expect(say({ ...failed('canceled'), state: 'canceled' })).toEqual(['broken off', 'abgebrochen'])
  // nobody has looked at it yet
  expect(say({ state: 'failed' })[0]).toBe('failed')
  expect(say({ how: 'now', by: { id: 'o', name: 'Otto' } })).toEqual(['done · begun by Otto', 'fertig · begonnen von Otto'])
  expect(say({ how: 'by_hand', by: { id: 'o', name: null }, state: 'running' })[0]).toBe('under way · repeated by Somebody')
  // a name that changes the direction of what stands behind it
  expect(say(failed('away', { system: 'ba\u202Enk' }))[0]).toBe('failed · ba[U+202E]nk was away')
  expect((['done', 'failed', 'running', 'queued', 'canceled', 'overdue'] as const).map((state) => toneOfTry({ state }))).toEqual(['good', 'bad', 'waiting', 'plain', 'plain', 'bad'])
})

describe('all tries of one planned time', () => {
  const end = (part: Partial<Series>) => [en, de].map((texts) => endWords(texts, series(part), clock))
  test('how they ended', () => {
    expect(end({})).toEqual([{ tone: 'good', text: 'done' }, { tone: 'good', text: 'fertig' }])
    expect(end({ tries: [one(1, failed('away')), one(2, failed('away')), one(3)] })).toEqual([{ tone: 'good', text: 'done at the third try' }, { tone: 'good', text: 'fertig beim dritten Versuch' }])
    // ten tries are the most that somebody can ask for. By hand there can be more
    expect(end({ tries: [one(11)] })[0]!.text).toBe('done at the eleventh try')
    expect(end({ tries: [one(12)] }).map(({ text }) => text)).toEqual(['done at try 12', 'fertig bei Versuch 12'])
    expect(end({ state: 'waits', tries: [one(1, failed('away'))], next: { number: 2, at: '2027-01-12T04:30:00Z' } })).toEqual([{ tone: 'info', text: 'tried again at 04:30' }, { tone: 'info', text: 'nächster Versuch um 04:30' }])
    expect(end({ state: 'runs', tries: [one(1, { state: 'running' })] })[0]).toEqual({ tone: 'info', text: 'under way' })
    expect(end({ state: 'runs', tries: [one(1, failed('away')), one(2, { state: 'running' })] })[0]!.text).toBe('The second try works now')
    // it waits for a person, and does not work
    expect(end({ state: 'runs', tries: [one(1, failed('away')), one(2, { state: 'waiting' })] })[0]!.text).toBe('waits')
    expect(end({ state: 'stopped', why: 'by_person', by: { id: 'o', name: 'Otto' }, tries: [one(1, failed('away'))] })).toEqual([{ tone: 'none', text: 'Otto stopped the tries' }, { tone: 'none', text: 'Otto hat die Versuche beendet' }])
    expect(end({ state: 'stopped', why: 'canceled', tries: [one(1, { state: 'canceled' })] })[0]).toEqual({ tone: 'none', text: 'broken off' })
  })

  test('every reason has its words in both languages', () => {
    const texts = (['last', 'too_late', 'refused', 'other_failure', 'release_gone', 'starter_gone', 'input_gone', 'budget_over', 'by_hand'] as const).map((why) => end({ state: 'over', why, tries: [one(1, failed('away'))] }))
    for (const both of texts) for (const { tone, text } of both) expect([tone, text.startsWith('tries.')]).toEqual(['bad', false])
    expect(new Set(texts.flat().map(({ text }) => text)).size).toBe(18)
    expect(end({ state: 'asks', why: 'changed', tries: [one(1, failed('other'))] })[0]).toEqual({ tone: 'info', text: 'waits for a person' })
  })

  test('a person who has to go on hears why, and from where', () => {
    const say = (part: Partial<Series>) => [en, de].map((texts) => askedWords(texts, series({ state: 'asks', why: 'changed', tries: [one(1, failed('other', { step: 'book', stepTitle: 'Book' }))], ...part })))
    expect(say({ outside: { done: 2, unknown: 0 } })).toEqual(['No new run: 2 actions were done outside already. Go on from “Book”?', 'Kein neuer Lauf: 2 Aktionen sind außerhalb schon geschehen. Bei „Book“ weitermachen?'])
    expect(say({ outside: { done: 1, unknown: 0 } })[0]).toStartWith('No new run: 1 action was done outside already.')
    expect(say({ why: 'unknown', outside: { done: 0, unknown: 1 } })[0]).toStartWith('No new run: nobody can say whether an action happened. Look in the system first.')
    expect(say({ tries: [one(1, failed('other'))] })[0]).toBe('No new run: something was changed outside already.')
    expect(say({ state: 'over' })).toEqual([null, null])
  })

  test('what comes next, and that something holds it up', () => {
    const say = (part: Partial<Series>) => [en, de].map((texts) => openWords(texts, series({ state: 'waits', tries: [one(1, failed('away'))], next: { number: 2, at: '2027-01-12T04:30:00Z' }, ...part }), NOW, clock))
    expect(say({ then: ['2027-01-12T05:30:00Z'] })).toEqual(['Next at 04:30, then at 05:30', 'Der nächste um 04:30, dann um 05:30'])
    expect(say({ then: ['2027-01-12T05:30:00Z', '2027-01-12T07:30:00Z'] })[0]).toBe('Next at 04:30, then at 05:30 and 07:30')
    expect(say({})[0]).toBe('Next at 04:30, and it is the last one')
    expect(say({ next: { number: 2, at: '2027-01-12T02:30:00Z' } })[0]).toStartWith('Due since 02:30.')
    // a moment late is no sign of trouble
    expect(say({ next: { number: 2, at: '2027-01-12T02:59:30Z' } })[0]).toStartWith('Next at 02:59')
    expect(say({ state: 'runs', next: null, tries: [one(1, failed('away')), one(2, { state: 'running' })] })).toEqual(['The second try works now', 'Er läuft gerade zum zweiten Mal'])
  })
})

test('a button that did nothing says why, also for a reason that this page does not know', () => {
  expect(['not_waiting', 'held', 'unknown', 'changed', 'release_revoked', 'toString', null].map(refusedWords)).toEqual(['tries.refused.not_waiting', 'tries.refused.held', 'tries.refused.unknown', 'tries.refused.changed', 'tries.refused.over', 'tries.refused.over', 'tries.refused.over'])
})

test('the page asks more often while a try works or is about to begin', () => {
  const waits = (at: string) => series({ state: 'waits', tries: [one(1, failed('away'))], next: { number: 2, at } })
  expect(triesSoon([], NOW)).toBe(30_000)
  expect(triesSoon([waits('2027-01-12T04:30:00Z')], NOW)).toBe(30_000)
  expect(triesSoon([waits('2027-01-12T03:00:20Z')], NOW)).toBe(5000)
  expect(triesSoon([series({ state: 'runs', tries: [one(2, { state: 'running' })] })], NOW)).toBe(5000)
  // it has ended, and nobody has looked yet what comes of it: "Tries are open now" must not stay for half a minute beside a try that is done
  for (const state of ['done', 'failed', 'canceled', 'overdue'] as const) expect([state, triesSoon([series({ state: 'runs', tries: [one(2, { state })] })], NOW)]).toEqual([state, 5000])
  // between two attempts of a step it waits for a moment only, and a person lets it wait for longer
  expect(triesSoon([series({ state: 'runs', tries: [one(2, { state: 'waiting', startedAt: '2027-01-12T02:59:40Z' })] })], NOW)).toBe(5000)
  expect(triesSoon([series({ state: 'runs', tries: [one(2, { state: 'waiting', startedAt: '2027-01-12T02:57:00Z' })] })], NOW)).toBe(30_000)
  expect(triesSoon([series({ state: 'runs', tries: [one(2, { state: 'waiting' })] })], NOW)).toBe(30_000)
})
