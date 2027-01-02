import { describe, expect, test } from 'bun:test'
import { draftOf, isSameDraft, problemsOfDraft, type TelephonesDraft, valueOfDraft } from '../draft.ts'
import { byName, countriesInWords } from '../words.ts'

describe('the fields', () => {
  test('nobody has said anything: every country, and a person decides about what costs more', () => {
    for (const nothing of [{}, null, undefined]) {
      expect(draftOf(nothing)).toEqual({ home: '', isSome: false, countries: [], beyond: 'ask', costly: 'ask', numbers: '' })
      expect(valueOfDraft(draftOf(nothing))).toEqual({})
    }
  })

  test('what is saved is read again as the same, and the country of a number without one always belongs to them', () => {
    const said = { home: 'DE', countries: ['AT', 'CH', 'DE'], beyond: 'refuse', costly: 'refuse', numbers: ['+49 180 1234567', '0041 900 123456'] }
    const draft = draftOf(said)
    expect(draft.countries).toEqual(['AT', 'CH'])
    expect(valueOfDraft(draft)).toEqual(said as ReturnType<typeof valueOfDraft>)
    expect(isSameDraft(draft, { ...draft, countries: ['CH', 'AT', 'DE'], numbers: ` ${draft.numbers}\n\n` })).toBe(true)
    expect(valueOfDraft({ ...draft, countries: [] })).toMatchObject({ countries: ['DE'] })
  })

  test('what happens with another country is said only where countries are named', () => {
    expect(valueOfDraft({ ...draftOf({ home: 'DE', countries: ['DE'], beyond: 'refuse' }), isSome: false })).toEqual({ home: 'DE' })
  })

  test('what cannot be saved says where and why', () => {
    const wrong = (part: Partial<TelephonesDraft>) => [...problemsOfDraft({ ...draftOf({}), ...part })].map(([field, { text, line }]) => [field, text, ...(line === undefined ? [] : [line])])
    expect(wrong({})).toEqual([])
    expect(wrong({ isSome: true })).toEqual([['countries', 'telephones.reaches.missing']])
    expect(wrong({ isSome: true, home: 'DE' })).toEqual([])
    expect(wrong({ numbers: '+49 180 1234567\n0180 1234567' })).toEqual([['numbers', 'telephones.numbers.wrong', '0180 1234567']])
  })
})

test('countries stand in the order of the alphabet of whoever reads them', () => {
  expect(byName('de', ['CH', 'AT', 'DE', 'EG']).map(({ name }) => name)).toEqual(['Ägypten', 'Deutschland', 'Österreich', 'Schweiz'])
  expect(countriesInWords('en', ['CH', 'DE', 'AT'])).toBe('Austria, Germany and Switzerland')
})
