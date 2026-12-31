/** What a try of a web search asks for and shows. What a service finds comes from outside, so it can have any shape and none of it may break the page. */
import { describe, expect, test } from 'bun:test'
import { LANGUAGES } from '../../../i18n/all.ts'
import { countriesIn, countryIn, foundIn, inputOf, piecesOf, siteOf, writtenIn } from '../tries.ts'

describe('what is asked', () => {
  test('a search has words and an answer has a question, and what nobody chose is left out', () => {
    expect(inputOf('pages', { words: ' customs Hamburg ', country: '', since: '' })).toEqual({ words: 'customs Hamburg' })
    expect(inputOf('news', { words: 'customs', country: 'DE', since: 'week' })).toEqual({ words: 'customs', country: 'DE', since: 'week' })
    expect(inputOf('answer', { words: 'When does it open?', country: 'AT', since: '' })).toEqual({ question: 'When does it open?', country: 'AT' })
  })
  test('every country has a name in every language, and they stand in the order of its letters', () => {
    for (const language of LANGUAGES) {
      const all = countriesIn(language)
      expect(new Set(all.map(({ id }) => id)).size).toBe(249)
      expect(all.filter(({ id, name }) => id === name)).toEqual([])
      expect(all.map(({ name }) => name)).toEqual(all.map(({ name }) => name).toSorted((a, b) => a.localeCompare(b, language)))
    }
    expect([countryIn('de', 'AT'), countryIn('en', 'AT')]).toEqual(['Österreich', 'Austria'])
  })
})

describe('what was found', () => {
  test('stands with its site, its day and what is said about it', () => {
    expect(foundIn([
      { title: 'Opening hours', address: 'https://customs.example.test/hours', text: 'x', changed_at: '2026-12-01' },
      { title: 'The port', address: 'https://pictures.example.test/1', picture: 'https://pictures.example.test/1.png', width: 800, height: 600 },
      { title: 'A film', address: 'https://videos.example.test/2', by: 'Port of Hamburg', length: '3:20' },
    ])).toEqual([
      { title: 'Opening hours', address: 'https://customs.example.test/hours', site: 'customs.example.test', day: '2026-12-01', about: null },
      { title: 'The port', address: 'https://pictures.example.test/1', site: 'pictures.example.test', day: null, about: '800 × 600' },
      { title: 'A film', address: 'https://videos.example.test/2', site: 'videos.example.test', day: null, about: 'Port of Hamburg · 3:20' },
    ])
  })
  test('of anything else nothing breaks: one without an address is left out, one without a title has its address', () => {
    for (const value of [null, undefined, 'text', 7, {}, { items: [] }]) expect(foundIn(value)).toEqual([])
    expect(foundIn([null, 3, 'x', {}, { title: 'No address' }, { address: 7 }, { address: ' ' }, { address: 'no address at all', title: 9, width: 'wide', height: 1 }])).toEqual([
      { title: 'no address at all', address: 'no address at all', site: 'no address at all', day: null, about: null },
    ])
    expect(siteOf('javascript:alert(1)')).toBe('')
  })
})

describe('an answer', () => {
  const sources = [{ number: 1, title: 'Hours', address: 'https://customs.example.test/hours' }, { number: 12, title: null, address: 'https://post.example.test/' }]
  test('its numbers lead to its sources, and a number without a source stays a number', () => {
    const written = writtenIn({ answer: 'It opens at 8 [1][12]. Bring a form [7].', sources })!
    expect(piecesOf(written).map((piece) => (typeof piece === 'string' ? piece : piece.number))).toEqual(['It opens at 8 ', 1, 12, '. Bring a form ', '[7]', '.'])
  })
  test('without words there is none, and sources of any other shape are left out', () => {
    for (const value of [null, 'x', [], {}, { answer: '' }, { answer: 4 }]) expect(writtenIn(value)).toBeNull()
    expect(writtenIn({ answer: 'Yes.', sources: [null, 'x', { number: '1', address: 'https://a.example.test' }, { number: 2 }] })).toEqual({ answer: 'Yes.', sources: [] })
    expect(writtenIn({ answer: 'Yes.', sources: 'none' })).toEqual({ answer: 'Yes.', sources: [] })
  })
})
