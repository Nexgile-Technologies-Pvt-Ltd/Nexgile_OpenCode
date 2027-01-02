import { expect, test } from 'bun:test'
import { checkIn } from '../../content-rules/index.ts'
import { countryIn, PHONES_CHECK, PHONES_SAY, phonesIn, phonesWords } from '../index.ts'

test('a page says the same in its language, with each country once and in words', () => {
  const reason = phonesWords('beyond', 'ask', ['KM', null, 'KM', 'GB'])
  expect(reason).toBe('It reaches a telephone in a country that this area has not named: Comoros (KM), no country, United Kingdom (GB). A person decides.')
  expect(phonesIn('en', reason)).toBe(reason)
  expect(phonesIn('de', reason)).toBe('Das erreicht ein Telefon in einem Land, das dieser Bereich nicht genannt hat: Komoren (KM), kein Land, Vereinigtes Königreich (GB). Ein Mensch entscheidet.')
  for (const rule of ['costly', 'beyond'] as const) for (const says of PHONES_SAY) expect(phonesIn('de', phonesWords(rule, says, ['DE']))).toMatch(/: Deutschland \(DE\)\. (?:Ein Mensch entscheidet|Es geht nicht hinaus)\.$/)
})

test('what it never said stays as it is', () => {
  expect(phonesIn('de', 'The system does not know this number.')).toBe('The system does not know this number.')
  expect([countryIn('de', 'AT'), countryIn('en', null)]).toEqual(['Österreich', 'no country'])
})

test('whoever decides reads it as the words of the Runtime, and not as those of a server of the company', () => {
  expect(checkIn('de', PHONES_CHECK, phonesWords('costly', 'ask', ['DE']))).toEqual({ name: 'Telefonnummern', reason: 'Das erreicht ein Telefon, das mehr kostet als ein gewöhnlicher Anruf: Deutschland (DE). Ein Mensch entscheidet.', isOurs: true })
})
