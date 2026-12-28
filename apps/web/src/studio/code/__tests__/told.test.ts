import { expect, test } from 'bun:test'
import type { Undecided } from '@nexgile/agent-spec/merge'
import { Told } from '../told'

const told = (...texts: string[]): Told => {
  const all = new Told()
  for (const text of texts) all.tell(text, [])
  return all
}

test('a text that the person has typed on from is older, and the last one is not', () => {
  const all = told('a', 'ab', 'abc')
  expect(['a', 'ab', 'abc'].map((text) => all.isOlder(text, []))).toEqual([true, true, false])
})

test('the page may leave texts out', () => {
  const all = told('a', 'ab', 'abc')
  expect(all.isOlder('ab', [])).toBe(true)
  expect(all.isOlder('abc', [])).toBe(false)
})

test('a text of somebody else goes in, and so does the one that an undo brings back after it', () => {
  const all = told('a', 'ab')
  expect(all.isOlder('theirs', [])).toBe(false)
  expect(all.isOlder('a', [])).toBe(false)
})

test('an undo of the page to a text that the editor told goes in once the page knew the newest', () => {
  const all = told('a', 'ab')
  expect(all.isOlder('ab', [])).toBe(false)
  expect(all.isOlder('a', [])).toBe(false)
})

test('the same text with other undecided places is not the one that was told', () => {
  const all = told('a', 'ab')
  expect(all.isOlder('a', [{} as Undecided])).toBe(false)
})

test('nothing is left from the file that was open before', () => {
  const all = told('a', 'ab')
  all.clear()
  expect(all.isOlder('a', [])).toBe(false)
})
