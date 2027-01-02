/** The fields themselves, with a person who types, are in Chromium: `apps/web/src/cloud/__tests__/wrong-click.browser.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { changedChars, closeWithTypedWords, guardTypedWords } from '../typed-words'

const LONG = 'Forty percent fewer questions by the end of March'

describe('how much of a field is not as it was', () => {
  test('what was typed or taken out counts, and what stood there already does not', () => {
    expect(changedChars('', LONG)).toBe(LONG.length)
    expect(changedChars(LONG, LONG)).toBe(0)
    expect(changedChars(`${LONG}.`, LONG)).toBe(1)
    expect(changedChars('one two three', 'one twenty-two three')).toBe(7)
    expect(changedChars('aaaa', 'aaa')).toBe(1)
    expect(changedChars(LONG, '')).toBe(LONG.length)
  })
})

describe('the key that closes the window', () => {
  test('asks for the dialog on top only, closes at Discard and stays at Keep writing', async () => {
    let isLost = true
    let isAsking = false
    let answer = false
    let closed = 0
    const close = () => { closed++ }
    const below = guardTypedWords({ wouldBeLost: () => true, isAsking: () => false, ask: () => { throw new Error('the one below was asked') } })
    const leave = guardTypedWords({ wouldBeLost: () => isLost, isAsking: () => isAsking, ask: () => Promise.resolve(answer) })
    closeWithTypedWords(close)
    await Promise.resolve()
    expect(closed).toBe(0)
    answer = true
    closeWithTypedWords(close)
    await Promise.resolve()
    expect(closed).toBe(1)
    isAsking = true
    closeWithTypedWords(close)
    await Promise.resolve()
    // The question is on the screen: it is answered there
    expect(closed).toBe(1)
    isAsking = false
    isLost = false
    closeWithTypedWords(close)
    expect(closed).toBe(2)
    leave()
    below()
    closeWithTypedWords(close)
    expect(closed).toBe(3)
  })
})
