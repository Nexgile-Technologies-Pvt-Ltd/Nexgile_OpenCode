/** EAS-5: the passage beside the results, cut around its words. */
import { describe, expect, test } from 'bun:test'
import { windowAround } from '../around.ts'

const marked = (text: string, word: string): Array<[number, number]> => [...text.matchAll(new RegExp(word, 'g'))].map((m) => [m.index, m.index + word.length])
const wordsOf = ({ text, marks }: ReturnType<typeof windowAround>) => marks.map(([from, to]) => text.slice(from, to))

describe('windowAround', () => {
  test('a short passage is shown whole, with its line breaks', () => {
    const text = 'One.\n\nA deputy approves.'
    expect(windowAround(text, marked(text, 'deputy'), 100)).toEqual({ text, marks: [[8, 14]] })
  })

  test('a long one is cut between words around the first mark, and the marks still stand on their words', () => {
    const text = `${'lorem ipsum '.repeat(100)}the deputy approves ${'dolor sit amet '.repeat(100)}and the deputy again`
    const cut = windowAround(text, marked(text, 'deputy'), 200)
    expect(cut.text.length).toBeLessThanOrEqual(200)
    expect(wordsOf(cut)).toEqual(['deputy'])
    expect(cut.text).toMatch(/^…(?:lorem|ipsum) .* (?:dolor|sit|amet)…$/)
  })

  test('the words in the last line, the first line, and none at all', () => {
    const last = `${'lorem ipsum '.repeat(100)}the deputy`
    expect(windowAround(last, marked(last, 'deputy'), 200)).toMatchObject({ text: expect.stringMatching(/^….*the deputy$/) })
    const first = `The deputy ${'lorem ipsum '.repeat(100)}`
    expect(windowAround(first, marked(first, 'deputy'), 200).text).toMatch(/^The deputy .*…$/)
    expect(windowAround(first, [], 200).text).toMatch(/^The deputy/)
  })

  test('without spaces, and never in the middle of a character', () => {
    const text = `${'漢字'.repeat(300)}代理${'😀'.repeat(300)}`
    const cut = windowAround(text, marked(text, '代理'), 101)
    expect(wordsOf(cut)).toEqual(['代理'])
    expect(cut.text.isWellFormed()).toBe(true)
    expect(cut.text.length).toBeLessThanOrEqual(101)
  })
})
