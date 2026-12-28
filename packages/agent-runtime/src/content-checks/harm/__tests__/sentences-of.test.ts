/** SAF-4: a text is cut into sentences, and nothing of it is left out. */
import { expect, test } from 'bun:test'
import { randomFrom } from '../../../testing/random.ts'
import { sentencesOf, stretchesOf } from '../sentences.ts'

const cut = (text: string) => [...sentencesOf(text)].map(({ start, end }) => text.slice(start, end))

test('a sentence ends where a person would say so', () => {
  expect(cut('My order is lost. Where is it? I wait!')).toEqual(['My order is lost.', 'Where is it?', 'I wait!'])
  expect(cut('Ask Dr. Lind, z. B. on the 3. of May, or call No. 5 now. Thanks.')).toEqual(['Ask Dr. Lind, z. B. on the 3. of May, or call No. 5 now.', 'Thanks.'])
  expect(cut('One line\nand another\n\n- a third')).toEqual(['One line', 'and another', '- a third'])
  expect(cut('He said “go!” Then he left.')).toEqual(['He said “go!”', 'Then he left.'])
  expect(cut('version 1.2.3 of example.com costs 4.50')).toEqual(['version 1.2.3 of example.com costs 4.50'])
  expect(cut('  ')).toEqual([])
})

test('two short sentences are also looked at together, and two long ones are not', () => {
  const text = 'The pills are here. I will take them all.'
  expect([...stretchesOf(text)].map(({ start, end }) => text.slice(start, end))).toEqual(['The pills are here.', 'I will take them all.', text])
  const long = `${'word '.repeat(30)}end. ${'word '.repeat(30)}end.`
  expect([...stretchesOf(long)]).toHaveLength(2)
})

test('every letter of a random text is in a sentence, and none is longer than the model reads', () => {
  const random = randomFrom(2036)
  const parts = ['word', ' ', ' ', ' ', '.', '. ', '! ', '?', '\n', 'Dr. ', '…', 'averyverylongword'.repeat(5), '"', 'ä', '😀', ') ', '1.']
  for (let round = 0; round < 3_000; round++) {
    const text = Array.from({ length: random.below(120) }, () => random.pick(parts)).join('')
    const seen = new Uint8Array(text.length)
    let last = 0
    for (const { start, end } of sentencesOf(text)) {
      expect(end).toBeGreaterThan(start)
      expect(end - start).toBeLessThanOrEqual(320)
      expect(start).toBeGreaterThanOrEqual(last === 0 ? 0 : last - 320)
      last = end
      seen.fill(1, start, end)
    }
    for (let i = 0; i < text.length; i++) if (seen[i] === 0 && /\S/.test(text[i]!)) throw new Error(`Letter ${i} of ${JSON.stringify(text)} is in no sentence`)
  }
})
