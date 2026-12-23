/** DRD-14: what a person reads of each speaker to know who it is. */
import { expect, test } from 'bun:test'
import { firstWords } from '../speakers.ts'

test('the example of what a speaker says ends with a whole word, and says that it goes on', () => {
  const short = 'How long does a customer have to send something back?'
  expect(firstWords(short)).toBe(short)
  expect(firstWords('x'.repeat(160))).toBe('x'.repeat(160))
  const long = firstWords(`${'The rule holds for everyone, also abroad. '.repeat(10)}`)
  expect(long).toEndWith(' everyone…')
  expect(long.length).toBeLessThanOrEqual(160)
  // no spaces, and no half of an emoji
  expect(firstWords('返品は十四日以内です。'.repeat(30))).toHaveLength(160)
  expect(firstWords('🚚'.repeat(200))).toBe(`${'🚚'.repeat(159)}…`)
})
