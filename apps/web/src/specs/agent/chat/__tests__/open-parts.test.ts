/** LIV-2: what a person opened of an answer is open after a reload too, for the answers touched last. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { ANSWERS_REMEMBERED, forgetOpenParts, isPartOpen, setPartOpen } from '../open-parts'

const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
let kept: Map<string, string>
const reload = () => forgetOpenParts()

beforeEach(() => {
  kept = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } })
  reload()
})
afterEach(() => {
  if (before) Object.defineProperty(globalThis, 'localStorage', before)
  else delete (globalThis as { localStorage?: unknown }).localStorage
  reload()
})

test('folded until somebody opens it; open and folded again hold over a reload', () => {
  expect(isPartOpen('a', 'answer')).toBe(false)
  setPartOpen('a', 'answer', true)
  setPartOpen('a', 'steps', true)
  reload()
  expect([isPartOpen('a', 'answer'), isPartOpen('a', 'steps'), isPartOpen('a', 'done'), isPartOpen('b', 'answer')]).toEqual([true, true, false, false])
  setPartOpen('a', 'answer', false)
  reload()
  expect([isPartOpen('a', 'answer'), isPartOpen('a', 'steps')]).toEqual([false, true])
})

test('the answers touched last are kept, and one with nothing open takes no place', () => {
  for (let i = 0; i < ANSWERS_REMEMBERED; i++) setPartOpen(`m${i}`, 'answer', true)
  setPartOpen('m0', 'steps', true)
  setPartOpen('new', 'answer', true)
  expect([isPartOpen('m0', 'answer'), isPartOpen('m1', 'answer'), isPartOpen('new', 'answer')]).toEqual([true, false, true])
  setPartOpen('new', 'answer', false)
  expect([...kept.values()][0]).not.toContain('new')
})

test('something else in its place, or a browser that refuses to keep anything, is no failure', () => {
  for (const value of ['null', '[]', '{', '"x"', '{"a":"answer","b":["answer","other"]}']) {
    kept.set('nexgile.specs.agentChat.open', value)
    reload()
    expect(isPartOpen('a', 'answer')).toBe(false)
  }
  expect(isPartOpen('b', 'answer')).toBe(true)
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('refused')
    },
  })
  reload()
  setPartOpen('a', 'answer', true)
  expect(isPartOpen('a', 'answer')).toBe(true)
})
