/** What our questions cost a source (ACR-9): the work in words, and the sum of the days or the people. */
import { expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import i18next from 'i18next'
import { sumOf, workOf } from '../CostsCard'

const words = i18next.createInstance()
await words.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })

test.each([
  [0, 'no work'], [0.004, '4 ms'], [0.24, '0.2 s'], [47, '47 s'], [60, '1 min'], [750, '12.5 min'], [3_599, '60 min'], [3_600, '1 h'], [12_600, '3.5 h'], [4_000_000, '1,111.1 h'],
])('%d seconds of work are %s', (seconds, said) => expect(workOf(seconds, words.t)).toBe(said))

test('a sum knows what at least one of its lines knows, and nothing that none does', () => {
  const line = { questions: 2, refused: 0, seconds: 1.5, bytes: null, usd: null, calls: null }
  expect(sumOf([])).toEqual({ questions: 0, refused: 0, seconds: 0, bytes: null, usd: null, calls: null })
  expect(sumOf([line, { ...line, refused: 1, bytes: 0, calls: 7 }, { ...line, bytes: 1_000, usd: 0.02, calls: 3 }])).toEqual({ questions: 6, refused: 1, seconds: 4.5, bytes: 1_000, usd: 0.02, calls: 10 })
})
