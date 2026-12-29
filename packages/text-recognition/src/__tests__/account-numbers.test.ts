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
      '?GB33 8UKB 2020 1555 5555 55', '?XX02 1203 0000 0000 2020 51', '?DE02', '?DES6 is a colour', 'constructor ?toString',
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

  test('what is sure already is not touched, also when it does not fit', () => {
    const words = cell('DE02 1203 0000 0000 2020 51 DE02 1203 0000 0000 2020 57')
    expect(provenAccounts(words)).toEqual(words)
  })
})
