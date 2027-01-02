/** What a person reads above the buttons when "tomorrow" has become another day (docs/agents/days-that-move.md), and beside a later time that they choose. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { movedBy, type Moving } from '../moved.ts'
import { textsOf } from '../pages/ChangeText.tsx'
import { MovedDays } from '../pages/MovedDays.tsx'
import { MovedThen } from '../pages/MovedThen.tsx'
import { standsOut } from '../read-first.ts'

const AT = '2027-01-06T10:00:00.000Z' // a Wednesday
const inputFields = { titles: { text: 'The letter' }, forms: {} }
type Word = Moving['words'][number]
const tomorrow: Word = { path: ['text'], written: 'tomorrow', says: 'day', shift: 1, writtenOn: '2027-01-04', meant: '2027-01-05', rightUntil: '2027-01-04', isMoved: true, reads: '2027-01-07' }
const moving = (...words: Array<Partial<Word>>): Moving => ({ on: '2027-01-06', timeZone: 'Europe/Berlin', words: words.map((word) => ({ ...tomorrow, ...word })) })
const view = { inputFields, agent: 'writer', goesAt: null, notNow: null, moving: moving({}) } as unknown as Parameters<typeof MovedDays>[0]['view']

function words(language: Language, children: ReactNode): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(<ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>{children}</ConsoleProvider>)
    .replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}
const read = (language: Language, of: typeof view): string => words(language, <MovedDays view={of} times={timesIn(language, 'Europe/Berlin', AT, AT)} />)

describe('above the buttons', () => {
  test('"tomorrow" stands there with the day that it meant, and the one that whoever reads it now takes it for', () => {
    expect(read('en', view)).toBe('A day in the text means another one by now The letter: “tomorrow” was written on Monday, 4 January 2027 and meant Tuesday, 5 January 2027. Whoever reads it on Wednesday, 6 January 2027 takes it for Thursday, 7 January 2027. Say yes only when it is right as it stands. Otherwise change the text, or say no and write what is right.')
    expect(read('de', view)).toBe('Ein Tag im Text ist inzwischen ein anderer The letter: „tomorrow“ wurde am Montag, 4. Januar 2027 geschrieben und hieß Dienstag, 5. Januar 2027. Wer es am Mittwoch, 6. Januar 2027 liest, versteht Donnerstag, 7. Januar 2027. Sagen Sie nur Ja, wenn es so stimmt, wie es dasteht. Sonst ändern Sie den Text, oder sagen Sie Nein und schreiben Sie, was richtig ist.')
    // no agent is there to write it anew
    expect(read('en', { ...view, agent: null })).toEndWith('Say yes only when it is right as it stands.')
  })

  test('a week, a month, a day of the week, a day that is over and a field of its own', () => {
    const line = (word: Partial<Word>): string => read('en', { ...view, moving: moving(word) })
    expect(line({ written: 'next week', says: 'week', meant: '2027-01-04', reads: '2027-01-11' })).toContain('meant the week from Monday, 4 January 2027. Whoever reads it on Wednesday, 6 January 2027 takes it for the week from Monday, 11 January 2027.')
    expect(line({ written: 'next month', says: 'month', writtenOn: '2026-12-30', meant: '2027-01-01', reads: '2027-02-01' })).toContain('meant January 2027. Whoever reads it on Wednesday, 6 January 2027 takes it for February 2027.')
    expect(line({ written: 'on Tuesday', says: 'weekday', shift: 0, reads: null })).toContain('meant Tuesday, 5 January 2027. Whoever reads it on Wednesday, 6 January 2027 can take it for another day.')
    expect(line({ written: 'until 5 January', says: 'date', shift: null, reads: null })).toStartWith('A day in it is over by now The letter: “until 5 January” is over on Wednesday, 6 January 2027. Say yes')
    expect(line({ path: ['visit', 'on'], written: null, says: 'date', shift: null, reads: null })).toStartWith('A day in it is over by now visit › on is Tuesday, 5 January 2027, and that is over by then. Say yes')
    expect(line({ path: ['at'], written: null, says: 'moment', shift: null, meant: '2027-01-05T08:00:00.000Z', reads: null })).toMatch(/at is .*09:00.*, and that is over by then\./)
  })

  test('what goes out later says so, and what still means the same says nothing', () => {
    expect(read('en', { ...view, goesAt: AT })).toStartWith('When it goes out, a day in the text means another one')
    expect(read('en', { ...view, goesAt: AT, moving: moving({ written: '5 January', says: 'date', shift: null, reads: null }) })).toStartWith('When it goes out, a day in it is over')
    const same = moving({ isMoved: false, reads: '2027-01-05' })
    expect([read('en', { ...view, moving: same }), read('en', { ...view, moving: null })]).toEqual(['', ''])
    const first = { checks: [], danger: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, mailSender: null, mailInCopy: false, notNow: null, readsAlike: null, putsBack: null, keepsOtherwise: [], twoWays: [], unfinished: [], unread: [], oneOf: [], answered: [], isAnswer: false, state: 'open', speaksFor: null, onlyClaimed: null, standsOtherwise: null, cameAgain: null, wanted: null, promised: null, otherDay: null, notAttached: null, cameIn: null, appointment: null, nobodyReads: [] }
    expect([view.moving, same, null].map((one) => standsOut({ ...first, moving: one } as never))).toEqual([true, false, false])
  })

  test('a word that turns the text around does nothing here, and the text with the day can be changed', () => {
    expect(read('en', { ...view, moving: moving({ written: 'tomor\u202ewor' }) })).not.toContain('\u202e')
    const of = { agent: 'writer', takesBack: false, speaksFor: null, onlyClaimed: null, standsOtherwise: null, input: { text: 'We come tomorrow.', on: '2027-01-05' }, shows: null, unfinished: [], otherDay: null, notAttached: null, cameIn: null, nobodyReads: [], moving: view.moving } as Parameters<typeof textsOf>[0]
    expect([textsOf(of), textsOf({ ...of, moving: moving({ isMoved: false }) }), textsOf({ ...of, agent: null })]).toEqual([['text'], [], []])
  })
})

describe('beside a later time', () => {
  const now = Date.now()
  const day = (days: number): string => new Date(now + days * 86_400_000).toISOString().slice(0, 10)
  const of = (word: Partial<Word>): Moving => ({ on: day(0), timeZone: 'UTC', words: [{ ...tomorrow, writtenOn: day(0), meant: day(1), rightUntil: day(0), isMoved: false, reads: day(1), ...word }] })
  const at = (days: number): string => `${day(days)}T12:00:00.000Z`

  test('a word that is right today is said when it is another one on the day that is chosen', () => {
    expect(movedBy(of({}), at(2))).toEqual([{ word: of({}).words[0]!, on: day(2), reads: day(3) }])
    expect([movedBy(of({}), null), movedBy(null, at(2)), movedBy(of({ rightUntil: day(4) }), at(2))]).toEqual([[], [], []])
    // it stands above the buttons already, and means the next day again one day later
    const moved = of({ writtenOn: day(-2), meant: day(-1), rightUntil: day(-2), isMoved: true, reads: day(1) })
    expect(movedBy(moved, at(0))).toEqual([])
    expect(movedBy(moved, at(1)).map(({ reads }) => reads)).toEqual([day(2)])
  })

  test('it is said in words', () => {
    const moving = of({ writtenOn: '2027-01-06', meant: '2027-01-07', rightUntil: '2027-01-06' })
    const then = (language: Language, goesAt = '2027-01-08T12:00:00.000Z'): string => words(language, <MovedThen view={{ moving, inputFields: inputFields as never }} goesAt={goesAt} times={timesIn(language, 'UTC', AT, AT)} />)
    expect(then('en')).toBe('At this time, something in it is not right any more: The letter: “tomorrow” was written on Wednesday, 6 January 2027 and meant Thursday, 7 January 2027. Whoever reads it on Friday, 8 January 2027 takes it for Saturday, 9 January 2027.')
    expect(then('en', '2027-01-06T20:00:00.000Z')).toBe('')
    expect(then('de')).toStartWith('Zu dieser Zeit stimmt etwas darin nicht mehr: The letter: „tomorrow“ wurde am Mittwoch, 6. Januar 2027 geschrieben')
  })
})
