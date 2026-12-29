import { expect, test } from 'bun:test'
import type { ObjectData } from '../../schema/index.ts'
import { randomFrom } from '../../testing/index.ts'
import { claimsOf, textsIn, withoutSentences } from '../index.ts'

const LETTER = `Dear Ms Lind,

your parcel is lost. The money is there within two days. We are sorry.

- **One thing.**
- Two things [source 1]

1. The first item
2. The second item

| Day | Hours |
|---|---|
| Monday | 8 |
| Friday | 6 |

Kind regards
Ben`
const claims = claimsOf(LETTER)
const without = (...said: string[]): string => withoutSentences(LETTER, claims.filter(({ text }) => said.includes(text)).map(({ start, end }) => ({ field: '', start, end }))) as string

test('a sentence goes with the space before it, and the others stay as they are', () => {
  expect(without('The money is there within two days.')).toBe(LETTER.replace(' The money is there within two days.', ''))
  expect(without('your parcel is lost.')).toBe(LETTER.replace('your parcel is lost. ', ''))
  expect(without('We are sorry.')).toBe(LETTER.replace(' We are sorry.', ''))
})

test('an item, a row and a paragraph go as a whole', () => {
  expect(without('One thing.')).toBe(LETTER.replace('- **One thing.**\n', ''))
  expect(without('Two things')).toBe(LETTER.replace('- Two things [source 1]\n', ''))
  expect(without('The first item')).toBe(LETTER.replace('1. The first item\n', ''))
  expect(without('Day: Monday; Hours: 8')).toBe(LETTER.replace('| Monday | 8 |\n', ''))
  expect(without('your parcel is lost.', 'The money is there within two days.', 'We are sorry.')).toBe(LETTER.replace('your parcel is lost. The money is there within two days. We are sorry.\n\n', ''))
})

test('a table without a row has no head', () => {
  expect(without('Day: Monday; Hours: 8', 'Day: Friday; Hours: 6')).toBe(LETTER.replace(/\| Day[\s\S]*6 \|\n\n/u, ''))
})

test('a sign of bold text does not stay alone', () => {
  const [first] = claimsOf('**The parcel is lost. We send it again.**')
  expect(withoutSentences('**The parcel is lost. We send it again.**', [{ field: '', ...first! }])).toBe('We send it again.')
})

test('a sign stands an even number of times in what is left, however often it stood there', () => {
  const text = '**It is lost. It is paid.** **We are sorry.**'
  for (const out of claimsOf(text)) expect((withoutSentences(text, [{ field: '', ...out }]) as string).split('**').length % 2).toBe(1)
})

test('what is left of a line stays as far from the border as it was', () => {
  expect(withoutSentences('- Lost\n\n   It is paid. It is sent.', [{ field: '', start: 11, end: 22 }])).toBe('- Lost\n\n   It is sent.')
})

test('nothing is left when each sentence goes', () => {
  expect(withoutSentences('Only this one.', [{ field: '', start: 0, end: 14 }])).toBe('')
  expect(withoutSentences({ letter: 'Only this one.' }, [{ field: 'letter', start: 0, end: 14 }])).toEqual({ letter: '' })
})

test('a text of a list that is empty is no longer in the list', () => {
  const output = { points: ['The parcel is lost.', 'We send it again.'], more: [{ why: 'It was the carrier.' }], amount: 5, none: null }
  expect(withoutSentences(output, [{ field: 'points.1', start: 0, end: 19 }])).toEqual({ ...output, points: ['We send it again.'] })
  expect(withoutSentences(output, [{ field: 'more.1.why', start: 0, end: 19 }])).toEqual({ ...output, more: [{ why: '' }] })
})

test('a text that was empty before stays in its list', () => {
  expect(withoutSentences({ points: ['', 'We send it again.'] }, [{ field: 'points.2', start: 0, end: 17 }])).toEqual({ points: [''] })
})

const SCHEMA = {
  type: 'object',
  properties: {
    letter: { type: 'string' },
    kind: { type: 'string', enum: ['a complaint', 'a question'] },
    word: { type: 'string' },
    number: { type: 'string' },
    day: { type: 'string', format: 'date' },
    amount: { type: 'string', format: 'decimal' },
    points: { type: 'array', items: { type: 'object', properties: { why: { type: 'string' } }, required: ['why'] } },
    count: { type: 'integer' },
  },
  required: ['letter'],
} as unknown as ObjectData

test('only texts have sentences: no choice, no day, no amount, and no word that names a kind', () => {
  const output = { letter: 'The parcel is lost.', kind: 'a complaint', word: 'complaint', number: 'INV-4711', day: '2026-12-28', amount: '12.50', points: [{ why: 'It was the carrier.' }], count: 3 }
  expect(textsIn(output, SCHEMA)).toEqual([
    { field: 'letter', text: 'The parcel is lost.' },
    { field: 'number', text: 'INV-4711' },
    { field: 'points.1.why', text: 'It was the carrier.' },
  ])
  // nobody says what the fields are
  expect(textsIn(output).map(({ field }) => field)).toEqual(['letter', 'kind', 'number', 'day', 'amount', 'points.1.why'])
  expect(textsIn('We send it again.')).toEqual([{ field: '', text: 'We send it again.' }])
  expect(textsIn(null)).toEqual([])
  // a name alone is what a field holds, and nothing that somebody claims
  expect(textsIn({ town: 'Kiel', order: '4711', gap: ' ' })).toEqual([{ field: 'order', text: '4711' }])
})

test('whichever sentences go, the others are still there, in their order', () => {
  const random = randomFrom(7)
  const parts = ['The parcel is lost.', 'We send it again!', 'Is that right?', 'It costs EUR 12.50.', '**The carrier was late.**', 'On 3 May 2026 it was sent. [source 2]']
  const begins = ['', '', '- ', '1. ', '> ', '## ']
  for (let round = 0; round < 3_000; round++) {
    const paragraphs = Array.from({ length: 1 + random.below(5) }, () => begins[random.below(begins.length)]! + Array.from({ length: 1 + random.below(4) }, () => parts[random.below(parts.length)]!).join(' '))
    const text = paragraphs.join(random.below(2) === 0 ? '\n\n' : '\n')
    const all = claimsOf(text)
    const out = all.filter(() => random.below(3) === 0)
    const rest = withoutSentences(text, out.map(({ start, end }) => ({ field: '', start, end }))) as string
    expect({ text, rest: claimsOf(rest).map((one) => one.text) }).toEqual({ text, rest: all.filter((one) => !out.includes(one)).map((one) => one.text) })
  }
})
