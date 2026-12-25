/** The set itself: what stands in it, and whether the words that count a question find the right ones. */
import { describe, expect, test } from 'bun:test'
import { asksAbout, DESCRIPTIONS, KINDS, saysNumber } from '../descriptions.ts'
import { questionsOf } from '../measure.ts'

const withGap = DESCRIPTIONS.filter(({ gap }) => gap)

test('ten short, ten long and ten with a gap, each with a name of its own, and a third of them in German', () => {
  expect(KINDS.map((kind) => DESCRIPTIONS.filter((one) => one.kind === kind).length)).toEqual([10, 10, 10])
  expect(new Set(DESCRIPTIONS.map(({ id }) => id)).size).toBe(30)
  expect(KINDS.map((kind) => DESCRIPTIONS.filter((one) => one.kind === kind && one.language === 'de').length)).toEqual([3, 3, 4])
  expect(DESCRIPTIONS.filter(({ kind, gap }) => (kind === 'gaps') !== (gap !== undefined))).toEqual([])
})

test('a short one is a sentence or two, and a long one is a page', () => {
  for (const { id, kind, text } of DESCRIPTIONS) {
    if (kind === 'short') expect([id, text.length < 200]).toEqual([id, true])
    if (kind === 'long') expect([id, text.length > 1_500]).toEqual([id, true])
  }
})

test('the person says each number that a package has to hold', () => {
  for (const { id, text, knows, holds } of DESCRIPTIONS) expect([id, holds.filter((digits) => !saysNumber(`${text}\n${knows}`, digits))]).toEqual([id, []])
})

describe('a question about the gap', () => {
  test.each(withGap.map(({ id, gap }) => [id, gap!] as const))('%s: its words find the questions about it', (_id, gap) => {
    expect(gap.such_as.filter((question) => !asksAbout(gap, question))).toEqual([])
  })

  test('the words find none of the questions about another gap', () => {
    const wrong = withGap.flatMap((one) => withGap.filter(({ id }) => id !== one.id).flatMap((other) => other.gap!.such_as.filter((question) => asksAbout(one.gap!, question)).map((question) => `${one.id}: ${question}`)))
    expect(wrong).toEqual([])
  })

  test('the beginning of a word is enough, and a number is only itself', () => {
    const gap = { what: 'x', such_as: ['x'], asked: [['approv'], ['80']] }
    expect(['Who APPROVES above 80 euros?', 'Approval of 80?', 'Who approves 800?', 'Who approves 80.50?', 'Who disapproves of 80?', 'Who pays 80?'].map((question) => asksAbout(gap, question))).toEqual([true, true, false, false, false, false])
  })

  test('questions are taken from the card with their answers, and from the text', () => {
    expect(questionsOf({
      text: 'I looked at it. Who pays?\n- **Is it urgent?** Then say so.',
      questions: [
        { id: 'q1', kind: 'choice', text: 'Who approves?', options: [{ id: 'a', label: 'The lead' }, { id: 'b', label: 'Nobody' }], recommended: null, other: true },
        { id: 'q2', kind: 'text', text: 'Which limit?' },
      ],
    })).toEqual(['Who approves? (The lead / Nobody)', 'Which limit?', 'Who pays?', 'Is it urgent?'])
    expect(questionsOf({ text: 'Done.', questions: null })).toEqual([])
  })
})

test('a number is found as people and files write it, and not in a longer one', () => {
  for (const text of ['3000', 'max: "3000.00"', '3,000 euros', '3.000 Euro', 'EUR 3000', '(3000)', 'up to 3000.']) expect([text, saysNumber(text, '3000')]).toEqual([text, true])
  for (const text of ['13000', '30000', '3,000,000', '3000,500', '2.3000', '300', '']) expect([text, saysNumber(text, '3000')]).toEqual([text, false])
  expect([saysNumber('at 5 percent', '5'), saysNumber('at 0.5 percent', '5'), saysNumber('15 percent', '5'), saysNumber('5.5', '5')]).toEqual([true, false, false, true])
})
