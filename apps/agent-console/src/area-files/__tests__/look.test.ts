/** What the page of all files makes of its address, and of what the Runtime says about a file. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { addressText, ageIn, caseToHold, isLooking, type ListedFile, type Looked, lookedIn, LOOKS_FOR_NOTHING, namesOf, nameOfFile, queryOf, whatBecame, whoText, whyStays } from '../look.ts'
import { filesToChoose, startsToChoose, withFile } from '../pages/HowLarge.tsx'
import { daysText, daysToChoose, isLonger } from '../pages/HowLong.tsx'
import { roomText } from '../pages/Room.tsx'

const HOUR = 3_600_000
const [en, de] = [textsOf('en'), textsOf('de')]
const file = (more: Partial<ListedFile> = {}): ListedFile => ({
  id: 'file-1', name: 'order.pdf', type: 'application/pdf', size: 1200, addedAt: '2027-01-10T08:00:00.000Z', who: { kind: 'person', name: 'Mia Member' }, isDrawn: false, aiWords: null, staysIn: null, case: { id: 'case-1', key: 'order-7', run: 'run-1', isTry: false },
  package: 'orders', workflow: null, base: null, kept: { why: 'day', at: '2027-04-10T08:00:00.000Z' }, personal: [], sameElsewhere: 0, mayOpen: true, ...more,
})
const plain = (text: string): string => text.replace(/\s/g, ' ')

describe('what somebody looks for', () => {
  test('stands in the address, and what is not known there is left out', () => {
    const looked: Looked = lookedIn(new URLSearchParams('search=%20bank%20&kind=excel&origin=came&age=90&only=bank&before=x'))
    expect(looked).toEqual({ search: 'bank', kind: 'excel', origin: 'came', age: '90', only: 'bank', sha256: '', mark: '' })
    expect(queryOf(looked)).toEqual({ search: 'bank', kind: 'excel', origin: 'came', olderThanDays: 90, only: 'bank' })
    expect(addressText(looked, 'next')).toBe('?search=bank&kind=excel&origin=came&age=90&only=bank&before=next')
    const nothing = lookedIn(new URLSearchParams('kind=toString&origin=sideways&age=-3&only='))
    expect([nothing, isLooking(nothing), addressText(nothing), queryOf(nothing)]).toEqual([LOOKS_FOR_NOTHING, false, '', {}])
    // a file that somebody has in their hand
    const inHand = { ...LOOKS_FOR_NOTHING, sha256: 'a'.repeat(64) }
    expect([lookedIn(new URLSearchParams(addressText(inHand))), isLooking(inHand), queryOf(inHand)]).toEqual([inHand, true, { sha256: 'a'.repeat(64) }])
    expect(lookedIn(new URLSearchParams({ sha256: 'A'.repeat(64), mark: 'a b' }))).toEqual(LOOKS_FOR_NOTHING)
    // the longest text that the Runtime takes, and a number of days that the page does not offer
    expect(lookedIn(new URLSearchParams({ search: 'x'.repeat(500), age: '45' }))).toMatchObject({ search: 'x'.repeat(200), age: '45' })
  })
})

describe('a file', () => {
  test('goes when its case is over, and stays for four reasons', () => {
    expect(whyStays(file())).toBeNull()
    expect(whyStays(file({ kept: { why: 'always', at: null } }))).toBeNull()
    expect(whyStays(file({ case: null }))).toBeNull()
    expect(whyStays(file({ kept: { why: 'open', at: null } }))).toBe('open')
    expect(whyStays(file({ kept: { why: 'hold', at: null } }))).toBe('held')
    expect(whyStays(file({ case: null, kept: { why: 'base', at: null } }))).toBe('base')
    expect(whyStays(file({ case: { id: 'case-1', key: 'try', run: 'run-1', isTry: true } }))).toBe('try')
    expect(whyStays(file({ kept: { why: 'deleting', at: null } }))).toBe('gone')
  })

  test('can be held with its case, once, also while the case is open', () => {
    expect([file(), file({ kept: { why: 'open', at: null } }), file({ kept: { why: 'always', at: null } })].map(caseToHold)).toEqual(['case-1', 'case-1', 'case-1'])
    expect([file({ kept: { why: 'hold', at: null } }), file({ case: null }), file({ case: { id: 'case-1', key: null, run: null, isTry: true } }), file({ kept: { why: 'deleting', at: null } })].map(caseToHold)).toEqual([null, null, null, null])
  })

  test('was deleted when no answer came and the list has it no more, and was not while one of them could still go', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => file({ id })) as [ListedFile, ListedFile, ListedFile]
    const now = (...files: ListedFile[]) => new Map(files.map((one) => [one.id, one]))
    const held = file({ id: 'b', kept: { why: 'hold', at: null } })
    const deleting = file({ id: 'c', name: null, kept: { why: 'deleting', at: null } })
    expect(whatBecame([a, b, c], now())).toEqual({ deleted: 3, deleting: 0, left: [] })
    expect(whatBecame([a, b, c], now(held, deleting))).toEqual({ deleted: 2, deleting: 1, left: [{ file: held, why: 'held' }] })
    // nothing was done, or not everything: somebody can press again
    expect([whatBecame([a, b], now(a, b)), whatBecame([a, b], now(b)), whatBecame([b], now(held))]).toEqual([null, null, null])
  })

  test('is told apart by its case from another one with its name, and only then', () => {
    const named = (language: typeof en, ...files: ListedFile[]) => [...namesOf(language, files).values()].map((name) => name.replace(/[\u2068\u2069]/g, ''))
    const at = (id: string, key: string | null) => file({ id, case: { id: `case-${id}`, key, run: null, isTry: false } })
    expect(named(en, at('a', 'B-777'), file({ id: 'b', case: null }), at('c', null), file({ id: 'd', name: 'photo.jpg' }), file({ id: 'e', case: null, base: { id: 'rules', title: 'Rules' } }))).toEqual([
      'order.pdf (B-777)', 'order.pdf (Not used yet)', 'order.pdf (A forgotten case)', 'photo.jpg', 'order.pdf (Rules)',
    ])
    expect(named(de, at('a', 'B-777'), file({ id: 'b', case: null }))).toEqual(['order.pdf (B-777)', 'order.pdf (Noch nicht verwendet)'])
    expect(named(en, at('a', 'B-777'))).toEqual(['order.pdf'])
  })

  test('has a name, somebody who gave it, and an age in words', () => {
    expect([nameOfFile(en, file()), nameOfFile(en, file({ name: null })), nameOfFile(de, file({ name: null }))]).toEqual(['order.pdf', 'Deleted file', 'Gelöschte Datei'])
    const who = (kind: ListedFile['who']['kind'], name: string | null) => whoText(en, file({ who: { kind, name } }))
    expect([who('person', 'Mia Member'), who('person', null), who('outside', null), who('key', 'ERP'), who('system', 'mailbox'), who('source', null), who('agent', 'Clerk')]).toEqual([
      'Mia Member', 'Somebody', 'Somebody without an account', 'Access key “ERP”', 'mailbox', 'A source of a knowledge base', 'Clerk',
    ])
    expect([20_000, 5 * 60_000, 2 * HOUR, 47 * HOUR, 94.5 * 24 * HOUR].map((ms) => plain(ageIn(en, ms)))).toEqual(['just now', '5 minutes', '2 hours', '1 day', '94 days'])
    expect(plain(ageIn(de, 94 * 24 * HOUR))).toBe('94 Tage')
  })
})

test('the room is said with its limit, and without one where nobody has set one', () => {
  const space = { files: 12_418, bytes: 38_200_000_000, most: 100_000_000_000, state: 'free' as const, found: null, time: { days: null, next: null, recordDays: null }, passwords: { written: 0, ask: null }, sizes: { file: 52_428_800, start: null }, reading: [], links: { places: [], over: [] }, timeZone: 'UTC' }
  expect([roomText(en, space), roomText(de, space), roomText(en, { ...space, most: null, files: 1, bytes: 900 })]).toEqual(['12,418 files · 38.2 GB of 100 GB', '12.418 Dateien · 38,2 GB von 100 GB', '1 file · 900 B'])
  expect(roomText(en, { ...space, most: 500_000_000 })).toEndWith('of 500 MB')
})

describe('how large files can be', () => {
  const [usual, large, most] = [{ file: 50, start: null }, { file: 100, start: 500 }, { file: 100, start: 500 }]

  test('is never chosen larger than the settings file has, and what holds now is always there', () => {
    expect(filesToChoose(usual, most)).toEqual([1, 5, 10, 25, 50, 75, 100])
    expect(filesToChoose({ file: 12, start: null }, { file: 40, start: null })).toEqual([1, 5, 10, 12, 25, 40])
    expect(filesToChoose(large, { file: 40, start: null })).toEqual([1, 5, 10, 25, 40, 100])
  })

  test('a start holds at least one file, and is only without a limit where files are as large as usual', () => {
    expect(startsToChoose(usual, usual, most, false)).toEqual([50, 100, 150, 200, 300, 400, 500, null])
    expect(startsToChoose(large, usual, most, false)).toEqual([100, 150, 200, 300, 400, 500])
    expect(startsToChoose(usual, usual, { file: 50, start: 120 }, true)).toEqual([50, 100, 120])
    expect(startsToChoose(usual, usual, { file: 50, start: null }, true).at(-1)).toBeNull()
  })

  test('another size for a file keeps that of a start as far as it can', () => {
    expect([withFile(usual, 75, most), withFile(usual, 25, most), withFile({ file: 50, start: 60 }, 100, most), withFile(large, 50, most), withFile(usual, 75, { file: 75, start: 200 })])
      .toEqual([{ file: 75, start: 500 }, { file: 25, start: null }, { file: 100, start: 100 }, { file: 50, start: 500 }, { file: 75, start: 200 }])
  })
})

describe('how long files stay', () => {
  test('is said in days, in years, or as long as the record', () => {
    expect([1, 90, 365, 730, 400, false as const].map((days) => daysText(en, days))).toEqual(['1 day after the case ended', '90 days after the case ended', '1 year after the case ended', '2 years after the case ended', '400 days after the case ended', 'As long as the record of the case'])
  })

  test('is never chosen longer than the settings file has, and what holds now is always there', () => {
    expect(daysToChoose(false, false).slice(-2)).toEqual([3650, false])
    expect(daysToChoose(45, 90)).toEqual([7, 14, 30, 45, 60, 90])
    expect(daysToChoose(45, false)).toContain(45)
    expect(daysToChoose(45, false).at(-1)).toBe(false)
  })

  test('for longer needs a second person, and for less does not', () => {
    expect([isLonger(90, 180), isLonger(90, false), isLonger(90, 30), isLonger(false, 90), isLonger(false, false)]).toEqual([true, true, false, false, false])
  })
})
