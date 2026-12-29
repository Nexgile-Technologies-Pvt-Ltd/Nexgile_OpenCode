/** Whether a value that a case hides stands in a text that would leave (CNX-10), however somebody or a model writes it there. */
import { describe, expect, test } from 'bun:test'
import type { ContentKind } from '../../contracts/index.ts'
import { asWritten, eachText, standsIn } from '../stands-in.ts'

const stands = (kind: ContentKind, value: string, ...texts: string[]): boolean[] => texts.map((text) => standsIn(text, { kind, value }))

describe('a value that a case hides', () => {
  test('is found as a whole word, with other capitals and other signs between its words', () => {
    expect(stands('name', 'Petra Haferkamp', 'who is petra haferkamp', 'PETRA  HAFERKAMP, Hamburg', 'petra-haferkamp', 'Petra\nHaferkamp', 'Petra%Haferkamp')).toEqual([true, true, true, true, true])
    expect(stands('name', 'Petra Haferkamp', 'Petra', 'Petra Haferkampstrasse', 'Haferkamp Petra', '')).toEqual([false, false, false, false])
    expect(stands('email', 'petra.h@example.com', 'mail petra.h@example.com now', 'petra h example com', 'petra.h@example.org')).toEqual([true, true, false])
    expect(stands('name', 'Jörg Weiß', 'jörg weiß', 'JO\u0308RG WEIß')).toEqual([true, true])
    expect(stands('name', '...', 'a ... b')).toEqual([false])
  })

  test('a number is found with other spaces, dashes and dots, and within a longer one', () => {
    expect(stands('iban', 'DE02 1203 0000 0000 2020 51', 'DE02120300000000202051', 'de02-1203-0000-0000-2020-51', 'account DE02 1203 0000 0000 2020 51 closed', 'DE02 1203')).toEqual([true, true, true, false])
    expect(stands('card', '4111111111111111', '4111 1111 1111 1111', '4111.1111.1111.1111', '4111')).toEqual([true, true, false])
    // the start of a telephone number is written in many ways
    expect(stands('phone', '+49 30 5550 1234', '0049 30 55501234', '030/5550-1234', '030 5550 1235')).toEqual([true, true, false])
    // a short one stands in half of all numbers, so only the whole word counts
    expect(stands('phone', '110', 'call 110', 'drill 1100 watt')).toEqual([true, false])
  })

  test('a secret is found in the middle of a word, and an empty value nowhere', () => {
    expect(stands('secret', 'made-up-Key', 'xmade-up-keyx', 'made up key')).toEqual([true, false])
    expect([...stands('secret', '', 'x'), ...stands('name', '', 'x'), ...stands('iban', '', 'x')]).toEqual([false, false, false])
  })
})

test('an address is read as whoever gets it reads it, and what is no code stays', () => {
  expect(asWritten('https://a.example.com/search?q=Petra+Haferkamp&x=%C3%BC')).toBe('https://a.example.com/search?q=Petra Haferkamp&x=ü')
  expect(asWritten('https://a.example.com/a+b')).toBe('https://a.example.com/a+b')
  expect(asWritten('Petra%20Haferkamp')).toBe('Petra Haferkamp')
  expect(asWritten('1 + 1 = 2, 100 % of it, %zz and %ff')).toBe('1 + 1 = 2, 100 % of it, %zz and %ff')
})

test('every text of a value is looked at, and a number is a text', () => {
  expect(eachText({ words: 'a', steps: [{ do: 'fill', with: 'b' }, 1234567, null, true] }, (text) => `<${text}>`)).toEqual({ words: '<a>', steps: [{ do: '<fill>', with: '<b>' }, '<1234567>', null, true] })
})
