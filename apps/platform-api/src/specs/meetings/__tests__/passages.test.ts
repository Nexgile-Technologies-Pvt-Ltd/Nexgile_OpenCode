/** KNW-4: who said the words of typed notes, where no time says it. */
import { describe, expect, test } from 'bun:test'
import { withName } from '../passages.ts'

const DECIDED = 'Then we wait twelve months before we clear a grave, not six.'

describe('the name before the words of typed notes', () => {
  test('goes with them', () => {
    const notes = `Mia Member: Six months is too short.\nOlivia Owner: ${DECIDED}\nHenk Tester: Noted.`
    expect(withName(notes, DECIDED, 1000)).toBe(`Olivia Owner: ${DECIDED}`)
    expect(notes).toContain(withName(notes, DECIDED, 1000))
  })
  test('also in a list, in one word, in five, and in a language without capital letters', () => {
    for (const name of ['Olivia', 'Dr. Ana María de la', 'O. van der Berg', '王小明', 'المدير']) expect(withName(`First.\n- ${name}: ${DECIDED}`, DECIDED, 1000)).toBe(`${name}: ${DECIDED}`)
    expect(withName(`Olivia Owner:  ${DECIDED}`, DECIDED, 1000)).toBe(`Olivia Owner:  ${DECIDED}`)
  })
  test('only the name of the same line, right before the words', () => {
    expect(withName(`Olivia Owner:\n${DECIDED}`, DECIDED, 1000)).toBe(DECIDED)
    expect(withName(`Olivia Owner: Families told us. ${DECIDED}`, DECIDED, 1000)).toBe(DECIDED)
    expect(withName(`We talked about what comes next, and then said: ${DECIDED}`, DECIDED, 1000)).toBe(DECIDED)
    expect(withName(`at 12:30 ${DECIDED}`, DECIDED, 1000)).toBe(DECIDED)
  })
  test('nothing changes at the start of a text, for words that are not there, and when it would be too long', () => {
    expect(withName(DECIDED, DECIDED, 1000)).toBe(DECIDED)
    expect(withName(`Olivia Owner: ${DECIDED}`, 'Something else', 1000)).toBe('Something else')
    expect(withName(`Olivia Owner: ${DECIDED}`, DECIDED, DECIDED.length + 5)).toBe(DECIDED)
  })
})
