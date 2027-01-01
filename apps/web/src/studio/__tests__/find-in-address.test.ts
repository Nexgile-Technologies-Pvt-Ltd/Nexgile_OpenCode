import { expect, test } from 'bun:test'
import { withWords, wordsIn } from '../find-in-address'

test('the words of a search stand in the address, and nothing else of it changes', () => {
  expect(withWords('', 'find', 'refund')).toBe('?find=refund')
  expect(withWords('?view=papers&find=old', 'find', 'über 50 % & mehr')).toBe('?view=papers&find=%C3%BCber+50+%25+%26+mehr')
  expect(withWords('?view=papers&find=old', 'find', '')).toBe('?view=papers')
  expect(withWords('?find=old', 'find', '')).toBe('')
})

test('what is read from an address is what was written there, and never longer than a field takes', () => {
  for (const words of ['refund', 'über 50 % & mehr', '文書 + שלום', '"a" <b>']) expect(wordsIn(withWords('?a=1', 'find', words), 'find')).toBe(words)
  expect(wordsIn('?other=1', 'find')).toBe('')
  expect(wordsIn(`?find=${'x'.repeat(500)}`, 'find')).toHaveLength(200)
})
