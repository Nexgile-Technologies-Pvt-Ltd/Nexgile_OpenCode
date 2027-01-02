/** How a base is searched, as somebody writes it: the page sends only what is different. That it says no to the same as the Runtime is tested in scripts/__tests__/knowledge-base-page.test.ts. */
import { expect, test } from 'bun:test'
import { CONDITION_KINDS, SEARCH_WAYS } from '@nexgile/agent-spec/schema'
import { changedIn, type HowSearched, KINDS, needsReading, NEW_CONDITION, type Settings, wantedOf, WAYS, type WrittenCondition, type WrittenSettings, writtenOf, wrongSettings } from '../searching.ts'

const USUAL: Settings = { by: 'both', meaning: 0.6, limit: 5, least: 0, alike: 'keep', sort: false, draft: false, draftUsd: 1, where: [], length: 1600, shared: 0, age: null }
const written = (more: Partial<WrittenSettings> = {}): WrittenSettings => ({ ...writtenOf(USUAL), ...more })
const condition = (more: Partial<WrittenCondition>): WrittenCondition => ({ ...NEW_CONDITION, field: 'country', values: 'DE', ...more })

test('there is a word for each way and each comparison of the Runtime', () => {
  expect([[...WAYS].toSorted(), [...KINDS].toSorted()] as unknown[]).toEqual([[...SEARCH_WAYS].toSorted(), [...CONDITION_KINDS].toSorted()])
})

test('what stands there is no change until somebody changes it, and then only that is sent', () => {
  expect(changedIn(USUAL, written())).toEqual({})
  expect(changedIn(USUAL, written({ limit: ' 8 ', least: 0.4 }))).toEqual({ limit: 8, least: 0.4 })
  expect([wrongSettings(written({ length: '2,000', shared: '1.000' })), changedIn(USUAL, written({ length: '2,000', shared: '1.000' }))]).toEqual([{}, { length: 2000, shared: 1000 }])
  expect(changedIn(USUAL, written({ draft: true, draftUsd: '1,5' }))).toEqual({ draft: true, draftUsd: 1.5 })
  // money for drafts that nobody makes is no change, and nothing that could be wrong
  expect([changedIn(USUAL, written({ draftUsd: 'x' })), wrongSettings(written({ draftUsd: 'x' }))]).toEqual([{}, {}])
  // an amount that can be read in two ways is asked again, and one that is kept stands there so that it cannot be
  for (const draftUsd of ['1.500', '1,500']) expect(wrongSettings(written({ draft: true, draftUsd }))).toEqual({ draftUsd: 'inbox.field.unclear' })
  const kept = { ...USUAL, draft: true, draftUsd: 1.125 }
  expect([writtenOf(kept).draftUsd, wrongSettings(writtenOf(kept)), changedIn(kept, writtenOf(kept))]).toEqual(['1.1250', {}, {}])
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

test('of several conditions the first one that is wrong is named', () => {
  expect(wrongSettings(written({ where: [condition({}), condition({ values: '' }), condition({ field: '' })] })).where).toEqual({ at: 1, text: 'bases.how.wrong.value' })
  expect(wrongSettings(written({ where: [condition({ is: 'less' })] })).where).toEqual({ at: 0, text: 'bases.how.wrong.order' })
})
