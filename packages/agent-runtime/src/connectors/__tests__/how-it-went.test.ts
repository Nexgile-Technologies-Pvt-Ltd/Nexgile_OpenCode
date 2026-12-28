/** What an agent hears of a search that went by the settings of a base (KBS-4): in plain sentences, and never something of a part that it does not get. */
import { describe, expect, test } from 'bun:test'
import { DocumentConditionSchema } from '@nexgile/agent-spec/schema'
import type { FoundPart } from '../../search/index.ts'
import { CallFailure } from '../failure.ts'
import { howItWent, isAllUnder, nothingFits } from '../how-it-went.ts'
import { conditionsOf, whichDocuments } from '../knowledge/where.ts'

const part = { text: 'secret' } as FoundPart
const went = (more: Partial<Parameters<typeof howItWent>[0]> = {}) => ({ parts: [part], under: [], underCount: 0, alike: [], notSorted: null, ...more })
const FINE = { least: 0.4, notDrafted: null }

describe('What an agent hears', () => {
  test('is nothing when nothing was held back', () => {
    expect(howItWent(went(), FINE)).toEqual([])
    expect(howItWent(went({ parts: [] }), { ...FINE, notDrafted: 'for_decision' })).toEqual([])
  })
  test('is how many parts lie under the lowest score, and how many made room', () => {
    expect(howItWent(went({ under: [part], underCount: 1, alike: [part] }), FINE)).toEqual(['One more part lies under the lowest score of 0.4, so you do not get it.', 'One part made room for others because a better one says nearly the same.'])
    const two = howItWent(went({ under: [part], underCount: 12, alike: [part, part] }), FINE)
    expect(two).toEqual(['12 more parts lie under the lowest score of 0.4, so you do not get them.', '2 parts made room for others because a better one says nearly the same.'])
    expect(JSON.stringify(two)).not.toContain('secret')
  })
  test('is one sentence when nothing fits well enough', () => {
    const answer = went({ parts: [], under: [part], underCount: 3 })
    expect([isAllUnder(answer), isAllUnder(went()), isAllUnder(went({ parts: [] })), isAllUnder(null)]).toEqual([true, false, false, false])
    expect(howItWent(answer, FINE)).toEqual([])
    expect(nothingFits('the knowledge base "rules"', 0.4)).toContain('lies under its lowest score of 0.4, so you do not get it.')
  })
  test('is why something did not work', () => {
    for (const notSorted of ['no_model', 'away', 'late', 'kept'] as const) expect(howItWent(went({ notSorted }), FINE)).toEqual([expect.stringMatching(/^The parts stand in their first order, because they were not read again: .+\.$/)])
    for (const notDrafted of ['no_model', 'no_price', 'no_money', 'away', 'late', 'kept'] as const) expect(howItWent(went(), { least: 0, notDrafted })).toEqual([expect.stringMatching(/^The question was searched without a drafted answer: .+\.$/)])
  })
})

describe('Which documents', () => {
  test('are searched: the names of the fields, and no value', () => {
    expect(whichDocuments([], 'the base')).toEqual([])
    expect(whichDocuments(['country', 'country'], 'the base')[0]).toStartWith('Only the documents of the base were searched whose field "country" fits.')
    expect(whichDocuments(['country', 'language', 'until'], 'the base')[0]).toStartWith('Only the documents of the base were searched whose fields "country", "language" and "until" fit.')
  })
  test('of a condition without the field of the case nobody can say, and then nothing is searched', () => {
    const where = [{ field: 'Country', is: 'equals', value: ['DE', 7] }, { field: 'until', is: 'at_least', today: true, or_empty: true }, { field: 'owner', is: 'is_empty' }] as const
    expect(conditionsOf(where.map((one) => DocumentConditionSchema.parse(one)), '2027-06-01')).toEqual([{ field: 'country', is: 'equals', values: ['de', '7'], orEmpty: false }, { field: 'until', is: 'at_least', values: ['2027-06-01'], orEmpty: true }, { field: 'owner', is: 'is_empty', values: [], orEmpty: false }])
    expect(() => conditionsOf([{ field: 'country', is: 'equals', case: 'country' }], '2027-06-01')).toThrow(CallFailure)
  })
})
