/** For how long files stay, and until when one does (FIL-7). */
import { describe, expect, test } from 'bun:test'
import { fileTimeOf, keptUntil } from '../time.ts'

const NOW = new Date('2027-03-31T10:00:00Z')
const DAY = 86_400_000
const ago = (days: number): Date => new Date(NOW.getTime() - days * DAY)
const from = (days: number): Date => new Date(NOW.getTime() + days * DAY)
/** What the record of the area says: so many days since so long, the newest first. */
const said = (...lines: Array<[days: number | null, ago: number]>) => lines.map(([days, since]) => ({ days, at: ago(since) }))

describe('the time of an area', () => {
  test('is as long as the record when nobody has said another one', () => {
    expect(fileTimeOf([], null, NOW)).toEqual({ days: null, next: null })
    expect(fileTimeOf([], undefined, NOW)).toEqual({ days: null, next: null })
  })

  test('the first one, and a shorter one, hold a week after the record says so', () => {
    expect(fileTimeOf([], 90, NOW)).toEqual({ days: null, next: { days: 90, from: from(7) } })
    expect(fileTimeOf(said([90, 3]), 90, NOW)).toEqual({ days: null, next: { days: 90, from: from(4) } })
    expect(fileTimeOf(said([90, 7]), 90, NOW)).toEqual({ days: 90, next: null })
    expect(fileTimeOf(said([90, 100]), 30, NOW)).toEqual({ days: 90, next: { days: 30, from: from(7) } })
    expect(fileTimeOf(said([30, 6.9], [90, 100]), 30, NOW)).toEqual({ days: 90, next: { days: 30, from: from(0.1) } })
    expect(fileTimeOf(said([30, 7], [90, 100]), 30, NOW)).toEqual({ days: 30, next: null })
  })

  test('a longer one holds at once, and so does "as long as the record"', () => {
    expect(fileTimeOf(said([30, 100]), 90, NOW)).toEqual({ days: 90, next: null })
    expect(fileTimeOf(said([30, 100]), null, NOW)).toEqual({ days: null, next: null })
  })

  test('to and fro within a week never makes it shorter than the longest of the week', () => {
    expect(fileTimeOf(said([30, 1], [90, 2], [30, 100]), 30, NOW)).toEqual({ days: 90, next: { days: 30, from: from(6) } })
    expect(fileTimeOf(said([30, 1], [null, 2], [30, 100]), 30, NOW)).toEqual({ days: null, next: { days: 30, from: from(6) } })
  })

  test('an area that the settings do not name any more keeps the time that it had', () => {
    expect(fileTimeOf(said([30, 100]), undefined, NOW)).toEqual({ days: 30, next: null })
  })
})

describe('until when a file stays', () => {
  const FILE = { state: 'ready', isHeld: false, baseId: null, until: null, endedAt: ago(10), runEndedAt: ago(20), packageDays: null, isTry: false, addedAt: ago(25), caseId: 'case-1' } as const
  const ALWAYS = { time: { days: null, next: null }, recordDays: null }
  const day = (at: Date) => ({ why: 'day' as const, at })

  test('the earliest day counts: of the area, of its package, and of the record of its run', () => {
    expect(keptUntil(FILE, ALWAYS)).toEqual({ why: 'always' })
    expect(keptUntil(FILE, { ...ALWAYS, time: { days: 90, next: null } })).toEqual(day(from(80)))
    expect(keptUntil({ ...FILE, packageDays: 30 }, { ...ALWAYS, time: { days: 90, next: null } })).toEqual(day(from(20)))
    // a package never makes it longer
    expect(keptUntil({ ...FILE, packageDays: 300 }, { ...ALWAYS, time: { days: 90, next: null } })).toEqual(day(from(80)))
    expect(keptUntil({ ...FILE, packageDays: 30 }, ALWAYS)).toEqual(day(from(20)))
    expect(keptUntil(FILE, { time: { days: 90, next: null }, recordDays: 50 })).toEqual(day(from(30)))
  })

  test('a time that holds soon counts from then on', () => {
    expect(keptUntil(FILE, { ...ALWAYS, time: { days: null, next: { days: 5, from: from(4) } } })).toEqual(day(from(4)))
    expect(keptUntil(FILE, { ...ALWAYS, time: { days: 90, next: { days: 30, from: from(4) } } })).toEqual(day(from(20)))
  })

  test('nothing goes while it is needed', () => {
    const soon = { ...ALWAYS, time: { days: 1, next: null } }
    expect(keptUntil({ ...FILE, endedAt: null }, soon)).toEqual({ why: 'open' })
    expect(keptUntil({ ...FILE, isHeld: true, endedAt: null }, soon)).toEqual({ why: 'hold' })
    expect(keptUntil({ ...FILE, baseId: 'base-1', endedAt: null }, soon)).toEqual({ why: 'base' })
    expect(keptUntil({ ...FILE, state: 'gone', isHeld: true }, soon)).toEqual({ why: 'deleting' })
  })

  test('a file that nobody has used goes at its own time, and one of a try after 30 days', () => {
    expect(keptUntil({ ...FILE, caseId: null, endedAt: null, until: from(1) }, ALWAYS)).toEqual(day(from(1)))
    expect(keptUntil({ ...FILE, isTry: true }, { ...ALWAYS, time: { days: 1, next: null } })).toEqual(day(from(5)))
  })
})
