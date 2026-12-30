import { describe, expect, test } from 'bun:test'
import { provenAccounts } from '../account-numbers.ts'
import type { PageWord } from '../words.ts'

const UNSURE = 40
/** `?` before a word: nobody is sure of it. */
const cell = (line: string): PageWord[] => line.split(' ').map((text, i) => ({ text: text.replace('?', ''), x: i * 50, y: 0, w: 40, h: 20, certainty: text.startsWith('?') ? UNSURE : 95, block: 0, line: 0, isSure: !text.startsWith('?'), isLate: false }))
const said = (words: readonly PageWord[]): string => words.map(({ text, isSure }) => `${isSure ? '' : '?'}${text}`).join(' ')
const after = (line: string): string => said(provenAccounts(cell(line)))

// the numbers are those that banks and the registry print in their examples
describe('an account number that proves itself', () => {
  test.each([
    ['IBAN: ?DE02 1203 0000 0000 2020 51', 'IBAN: DE02 1203 0000 0000 2020 51'],
    // a zero looks like the letter
    ['IBAN: ?DEO2 1203 0000 0000 2020 51', 'IBAN: DE02 1203 0000 0000 2020 51'],
    ['?DE8937O400440532013000', 'DE89370400440532013000'],
    // and sometimes the engine writes both for the one zero that is there
    ['Pay to ?DE0O2 1203 0000 0000 2020 51', 'Pay to DE02 1203 0000 0000 2020 51'],
    ['Pay to ?DEO02 1203 0000 0000 2020 51. Thank you', 'Pay to DE02 1203 0000 0000 2020 51. Thank you'],
    ['?DEOO2 1203 0000 0000 2020 51', 'DE02 1203 0000 0000 2020 51'],
    ['?DE02120300000000O202051', 'DE02120300000000202051'],
    ['DE02 1203 ?0000O 0000 2020 51', 'DE02 1203 0000 0000 2020 51'],
    ['DE89 3704 0044 0532 ?0 ?O 130 00', 'DE89 3704 0044 0532 0 130 00'],
    // its last word is a single sign
    ['?CH9O3 0076 2011 6238 5295 7', '?CH9O3 0076 2011 6238 5295 7'],
    ['?NLO02 ABNA 0123 4567 89', 'NL02 ABNA 0123 4567 89'],
    ['?AT61 1904 3002 34S5 7320 1', 'AT61 1904 3002 345 7320 1'],
    ['?AT6I1 1904 3002 3457 3201', 'AT61 1904 3002 3457 3201'],
    ['NO93 ?86O01 1117 947', 'NO93 8601 1117 947'],
    ['Pay to ?DE89 ?3704 0044 0532 0130 ?00. Thank you', 'Pay to DE89 3704 0044 0532 0130 00. Thank you'],
    // letters belong into this one, and only the two check digits cannot be letters
    ['GB33 ?BUKB 2020 1555 5555 55', 'GB33 BUKB 2020 1555 5555 55'],
    ['?NO93 8601 1117 947 is ours, ?FI21 1234 5600 0007 85 is theirs', 'NO93 8601 1117 947 is ours, FI21 1234 5600 0007 85 is theirs'],
  ])('%s', (line, wanted) => expect(after(line)).toBe(wanted))

  test('what does not fit its check digits stays as unsure as it was, and as it was read', () => {
    for (const line of [
      // one digit is another one, two stand the other way round, one is missing, one is too many
      '?DE02 1203 0000 0000 2020 57', '?DE02 1230 0000 0000 2020 51', '?DE02 1203 0000 0000 2020 5', '?DE02 1203 0000 0000 2020 511',
      // a letter in the bank of a British one can be meant
      '?GB33 8UKB 2020 1555 5555 55', // one sign is too many, and nothing says which one, or another digit is wrong beside it, or a letter of the account can be meant
      '?DE002 1203 0000 0000 2020 51', '?DE0O2 1203 0000 0000 2020 57', '?DE0O2 1203 0000 0000 2020 5', '?DE0O02 1203 0000 0000 2020 51', '?GB33 BUKB 2020 1555 55S55 55',
      // two places could have been read twice, and leaving out the wrong one can hide a wrong digit, or make another number of a right one
      '?DE02Z1203O0000000902051', '?PL61I0O9010140000071219812874', '?NL1I ABNA 0100 5700 O59', '?DE0O2 1203 000O 0000 2020 51',
      '?XX02 1203 0000 0000 2020 51', '?DE02', '?DES6 is a colour', 'constructor ?toString',
    ]) expect(after(line), line).toBe(line)
  })

  test('each digit that is read as another one is found', () => {
    const right = 'DE02120300000000202051'
    for (let place = 2; place < right.length; place++) {
      for (const digit of '0123456789') {
        if (digit !== right[place]) expect(after(`?${right.slice(0, place)}${digit}${right.slice(place + 1)}`)).toStartWith('?')
      }
    }
  })

  test('one digit that is read as another one is found, also where another sign was read as two and a third one as a letter', () => {
    const LETTER: Readonly<Record<string, string>> = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B' }
    for (const right of ['DE02120300000000202051', 'AT611904300234573201']) {
      const places = [...right].flatMap((digit, at) => (at > 1 && LETTER[digit] ? [at] : []))
      for (const twice of places) for (const letter of places) for (let wrong = 2; wrong < right.length; wrong++) {
        if (new Set([twice, letter, wrong]).size < 3) continue
        for (const digit of '0123456789') {
          if (digit === right[wrong]) continue
          const read = [...right].map((sign, at) => (at === wrong ? digit : at === twice ? sign + LETTER[sign]! : at === letter ? LETTER[sign]! : sign)).join('')
          expect(after(`?${read}`), read).toBe(`?${read}`)
        }
      }
    }
  })

  test('what is sure already is not touched, also when it does not fit', () => {
    const words = cell('DE02 1203 0000 0000 2020 51 DE02 1203 0000 0000 2020 57')
    expect(provenAccounts(words)).toEqual(words)
  })
})
