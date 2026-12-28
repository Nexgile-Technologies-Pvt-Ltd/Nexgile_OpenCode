/** How a base is searched, as somebody writes it: the page says no to the same as the Runtime, and sends only what is different. */
import { describe, expect, test } from 'bun:test'
import { changedSettings, settingsProblem, USUAL_SETTINGS } from '@nexgile/agent-runtime/search'
import { CONDITION_KINDS, SEARCH_WAYS } from '@nexgile/agent-spec/schema'
import { changedIn, type HowSearched, isBare, KINDS, mayBeToday, needsReading, NEW_CONDITION, type Settings, wantedOf, WAYS, type WrittenCondition, type WrittenSettings, writtenOf, wrongSettings } from '../searching.ts'

const USUAL = USUAL_SETTINGS as Settings
const written = (more: Partial<WrittenSettings> = {}): WrittenSettings => ({ ...writtenOf(USUAL), ...more })
const condition = (more: Partial<WrittenCondition>): WrittenCondition => ({ ...NEW_CONDITION, field: 'country', values: 'DE', ...more })

test('there is a word for each way and each comparison of the Runtime', () => {
  expect([[...WAYS].toSorted(), [...KINDS].toSorted()] as unknown[]).toEqual([[...SEARCH_WAYS].toSorted(), [...CONDITION_KINDS].toSorted()])
})

test('what stands there is no change until somebody changes it, and then only that is sent', () => {
  expect(changedIn(USUAL, written())).toEqual({})
  expect(changedIn(USUAL, written({ limit: ' 8 ', least: 0.4 }))).toEqual({ limit: 8, least: 0.4 })
  expect(changedIn(USUAL, written({ draft: true, draftUsd: '1,5' }))).toEqual({ draft: true, draftUsd: 1.5 })
  // money for drafts that nobody makes is no change, and nothing that could be wrong
  expect([changedIn(USUAL, written({ draftUsd: 'x' })), wrongSettings(written({ draftUsd: 'x' }))]).toEqual([{}, {}])
  const where = [{ field: 'country', is: 'one_of' as const, values: ['DE', 'Berlin, Mitte'], today: false, orEmpty: true }]
  expect(changedIn({ ...USUAL, where }, writtenOf({ ...USUAL, where }))).toEqual({})
  expect(changedIn({ ...USUAL, where }, written({ where: [] }))).toEqual({ where: [] })
})

test('a condition that compares with nothing, or with the day of the search, sends no values that somebody wrote before', () => {
  const sent = (one: WrittenCondition) => changedIn(USUAL, written({ where: [one] })).where?.[0]
  expect(sent(condition({ is: 'is_empty', today: true, orEmpty: true }))).toEqual({ field: 'country', is: 'is_empty', values: [], today: false, orEmpty: false })
  expect(sent(condition({ field: ' valid to ', is: 'at_least', today: true }))).toEqual({ field: 'valid to', is: 'at_least', values: [], today: true, orEmpty: false })
  // "one of" and "begins with" compare with no day, so what is written counts
  expect(sent(condition({ is: 'one_of', today: true }))).toEqual({ field: 'country', is: 'one_of', values: ['DE'], today: false, orEmpty: false })
})

test('only another length reads all documents again', () => {
  expect([needsReading({ limit: 3 }), needsReading({ length: 800 }), needsReading({ shared: 0 })]).toEqual([false, true, true])
})

test('while all documents are read again, the next change goes on from what was asked for', () => {
  const next = { ...USUAL, length: 800 }
  expect(wantedOf({ settings: USUAL, rebuild: null } as unknown as HowSearched)).toBe(USUAL)
  expect(wantedOf({ settings: USUAL, rebuild: { settings: next } } as unknown as HowSearched)).toBe(next)
})

describe('the page says no to the same as the Runtime', () => {
  /** What the page would send if it did not look. */
  const taken = (one: WrittenSettings): boolean => {
    const number = (text: string) => (text.trim() === '' ? Number.NaN : Number(text.trim().replace(',', '.')))
    const settings = {
      ...one, limit: number(one.limit), draftUsd: one.draft ? number(one.draftUsd) : 1, length: number(one.length), shared: number(one.shared),
      where: one.where.map(({ values, today, orEmpty, ...rest }) => ({ ...rest, today: today && mayBeToday(rest.is), orEmpty: orEmpty && !isBare(rest.is), values: isBare(rest.is) || (today && mayBeToday(rest.is)) ? [] : values.split(',').map((value) => value.trim()).filter(Boolean) })),
    }
    return changedSettings.safeParse(settings).success && settingsProblem(settings) === null
  }

  test('about numbers', () => {
    for (const limit of ['', '0', '1', '50', '51', '1000', '1.5', '-1', 'x']) expect({ limit, ok: wrongSettings(written({ limit })).limit === undefined }).toEqual({ limit, ok: taken(written({ limit })) })
    for (const draftUsd of ['', '0', '0.001', '0.01', '1,5', '1000', '1000.5', '-1', 'x']) expect({ draftUsd, ok: wrongSettings(written({ draft: true, draftUsd })).draftUsd === undefined }).toEqual({ draftUsd, ok: taken(written({ draft: true, draftUsd })) })
    for (const length of ['', '199', '200', '1600', '4000', '4001', '1600.5'])
      for (const shared of ['', '0', '100', '101', '800', '801', '1600', '-5', '0.5'])
        expect({ length, shared, ok: Object.keys(wrongSettings(written({ length, shared }))).length === 0 }).toEqual({ length, shared, ok: taken(written({ length, shared })) })
  })

  test('about conditions, whichever way they compare', () => {
    for (const is of KINDS)
      for (const values of ['', 'DE', '12', '2027-01-31', '12, DE', ' , ', 'x'.repeat(201)])
        for (const [today, orEmpty] of [[false, false], [true, false], [false, true]] as const) {
          const one = written({ where: [condition({ is, values, today, orEmpty })] })
          expect({ is, values, today, orEmpty, ok: wrongSettings(one).where === undefined }).toEqual({ is, values, today, orEmpty, ok: taken(one) })
        }
    for (const field of ['', ' ', 'country', '1st', 'a/b', 'x'.repeat(61)]) expect({ field, ok: wrongSettings(written({ where: [condition({ field })] })).where === undefined }).toEqual({ field, ok: taken(written({ where: [condition({ field })] })) })
  })

  test('and names the first of them that is wrong', () => {
    expect(wrongSettings(written({ where: [condition({}), condition({ values: '' }), condition({ field: '' })] })).where).toEqual({ at: 1, text: 'bases.how.wrong.value' })
    expect(wrongSettings(written({ where: [condition({ is: 'less' })] })).where).toEqual({ at: 0, text: 'bases.how.wrong.order' })
  })
})
