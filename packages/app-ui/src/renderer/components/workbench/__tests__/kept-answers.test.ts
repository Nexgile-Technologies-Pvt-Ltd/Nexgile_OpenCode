/** What the editor keeps of the suggestions (SHW-7), so that the same is not asked twice. */
import { expect, test } from 'bun:test'
import { KeptAnswers } from '../kept-answers'

const at = (before: string, after = '\n}', path = '/w/total.ts', cut = 0) => ({ path, offset: before.length + cut, before, after })

test('the same place is not asked again, and typing along the answer goes on with it', () => {
  const kept = new KeptAnswers()
  kept.add(at('const rest = '), 'sum - voucher\nreturn rest')
  expect(kept.find(at('const rest = '))).toBe('sum - voucher\nreturn rest')
  expect(kept.find(at('const rest = sum'))).toBe(' - voucher\nreturn rest')
  expect(kept.find(at('const rest = sum - voucher\nreturn rest'))).toBeNull()
  expect(kept.find(at('const rest = sux'))).toBeNull()
  expect(kept.find(at('const rest ='))).toBeNull()
  // The text before it is another one, the text after it is, or the file is
  expect(kept.find(at('const best = '))).toBeNull()
  expect(kept.find(at('const rest = ', ')\n}'))).toBeNull()
  expect(kept.find(at('const rest = ', '\n}', '/w/pay.ts'))).toBeNull()
})

test('a place where the model had nothing is kept too, and only that place', () => {
  const kept = new KeptAnswers()
  kept.add(at('}\n'), '')
  expect(kept.find(at('}\n'))).toBe('')
  expect(kept.find(at('}\nc'))).toBeNull()
})

test('in a long file both texts are cut at their beginning', () => {
  const kept = new KeptAnswers()
  const long = 'x'.repeat(50) + 'const rest = '
  kept.add({ path: '/w/a.ts', offset: 9_063, before: long.slice(-40), after: '' }, 'sum')
  expect(kept.find({ path: '/w/a.ts', offset: 9_065, before: `${long}su`.slice(-40), after: '' })).toBe('m')
})

test('the newest answer for a place counts, a dropped one is gone, and old ones go', () => {
  const kept = new KeptAnswers()
  kept.add(at('a'), 'one')
  kept.add(at('a'), 'two')
  expect(kept.find(at('a'))).toBe('two')
  kept.add(at('a', '', '/w/b.ts'), 'other')
  kept.forget('/w/total.ts')
  expect(kept.find(at('a'))).toBeNull()
  expect(kept.find(at('a', '', '/w/b.ts'))).toBe('other')
  for (let i = 0; i < 80; i++) kept.add(at('y'.repeat(i + 1), '', '/w/c.ts'), 'z')
  expect(kept.find(at('a', '', '/w/b.ts'))).toBeNull()
})
