import { expect, test } from 'bun:test'
import { madeIn } from '../words.ts'

test('what a program has written into the memory has no package and no agent, and leaves no empty place in its line', () => {
  expect(madeIn({ package: 'refund', of: 'letter-reader' })).toEqual(['refund', 'letter-reader'])
  expect(madeIn({ package: 'refund', of: null })).toEqual(['refund'])
  expect(madeIn({ package: null, of: 'help-desk' })).toEqual(['help-desk'])
  expect(madeIn({ package: '', of: '' })).toEqual([])
})
