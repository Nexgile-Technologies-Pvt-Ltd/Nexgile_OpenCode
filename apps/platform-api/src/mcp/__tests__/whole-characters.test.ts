import { expect, test } from 'bun:test'
import { withWholeCharacters } from '../whole-characters.ts'

test('half of a character becomes the sign for a missing one, wherever it stands, and all else stays as it is', () => {
  const [first, second] = ['🧾'[0]!, '🧾'[1]!]
  expect(withWholeCharacters({ text: `a ${first}`, list: [second, { [`k${first}`]: 1 }], whole: 'a 🧾\u0000', none: null, at: 1, is: true })).toEqual({
    text: 'a \ufffd', list: ['\ufffd', { 'k\ufffd': 1 }], whole: 'a 🧾\u0000', none: null, at: 1, is: true,
  })
  for (const same of [undefined, null, 3, '', [], {}]) expect(withWholeCharacters(same)).toEqual(same)
})
