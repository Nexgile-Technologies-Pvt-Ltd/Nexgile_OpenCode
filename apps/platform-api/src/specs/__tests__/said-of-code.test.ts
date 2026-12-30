import { expect, test } from 'bun:test'
import { saidOfCode, withoutPlace } from '../said-of-code.ts'

test('who sees no code reads what was found, and not where', () => {
  for (const head of ['A check against the code on 2026-12-23', 'A check against the code', 'A second look at the code on 2026-12-23']) {
    for (const words of ['The fee is 4.00.', 'It says “4.00” (in the code “5.00” (twice)).', '']) {
      const whole = saidOfCode(head, words, { place: 'cobol/FEES (old).cbl:16-18, a.sql:3 in acme/shop, commit d1a8e5ad860b' }, 1_000)
      expect(whole).toBe(`${head} says: “${words}” (cobol/FEES (old).cbl:16-18, a.sql:3 in acme/shop, commit d1a8e5ad860b)`)
      expect(withoutPlace(whole)).toBe(`${head} says: “${words}”`)
    }
  }
})

test('what it was concluded from names no place and stays, and so does what a person wrote', () => {
  const concluded = saidOfCode('A second look at the code on 2026-12-23', 'A session ends.', { concluded: 'Nothing says otherwise.' }, 1_000)
  for (const text of [concluded, 'The shop says: “We close at six” (see the sign)', '', 'A second look at the code on Monday says: “no” (a.ts:1)']) expect(withoutPlace(text)).toBe(text)
})

test('a long text is cut in its words, never in the place', () => {
  const text = saidOfCode('A check against the code', '😀'.repeat(1_000), { place: 'a.ts:1' }, 200)
  expect(Array.from(text).length).toBeLessThanOrEqual(200)
  expect([text.isWellFormed(), text.endsWith('” (a.ts:1)')]).toEqual([true, true])
})
