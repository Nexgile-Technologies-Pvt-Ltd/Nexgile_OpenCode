/** RUL-3.2: which key is an answer, and the choice to turn the keys off. */
import { describe, expect, test } from 'bun:test'
import { ANSWER_BY_KEY, answerOfKey, keepKeys, keysAreOn, type PressedKey } from '../keys'

const press = (key: string, over: Partial<PressedKey> = {}): PressedKey => ({ key, ctrlKey: false, metaKey: false, altKey: false, repeat: false, isComposing: false, defaultPrevented: false, target: { closest: () => null }, ...over })

describe('a key', () => {
  test('1 to 4 answer in the order of the buttons, nothing else does', () => {
    expect(['1', '2', '3', '4'].map((k) => answerOfKey(press(k)))).toEqual(['right', 'wrong', 'unknown', 'not_mine'])
    for (const key of ['0', '5', 'Enter', ' ', 'constructor', 'toString']) expect(answerOfKey(press(key))).toBeNull()
    expect(Object.keys(ANSWER_BY_KEY)).toHaveLength(4)
  })

  test('is no answer with a modifier, held down, while words are composed, or once something else used it', () => {
    for (const over of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }, { defaultPrevented: true }]) expect(answerOfKey(press('1', over))).toBeNull()
  })

  test('is what a person types in a field, a list or a dialog', () => {
    const asked: string[] = []
    const inside = { closest: (selector: string) => (asked.push(selector), {}) }
    expect(answerOfKey(press('1', { target: inside }))).toBeNull()
    for (const part of ['textarea', 'select', 'dialog', '[contenteditable]']) expect(asked[0]).toContain(part)
    // the page itself, which has no `closest`
    expect(answerOfKey(press('1', { target: {} }))).toBe('right')
    expect(answerOfKey(press('1', { target: null }))).toBe('right')
  })
})

test('the keys are on until a person turns them off in this browser; a storage that refuses changes nothing', () => {
  const kept = new Map<string, string>()
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
  expect(keysAreOn(storage)).toBe(true)
  keepKeys(false, storage)
  expect(keysAreOn(storage)).toBe(false)
  keepKeys(true, storage)
  expect([keysAreOn(storage), kept.size]).toEqual([true, 0])
  const refuses = () => {
    throw new Error('SecurityError')
  }
  expect(keysAreOn({ getItem: refuses })).toBe(true)
  expect(() => keepKeys(false, { setItem: refuses, removeItem: refuses })).not.toThrow()
  expect(keysAreOn(null)).toBe(true)
})
