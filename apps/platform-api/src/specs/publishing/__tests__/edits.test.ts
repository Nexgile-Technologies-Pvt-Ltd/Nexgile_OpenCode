/** The parts of SRC-18 that need no database: which versions are ours, what is quoted, and a page's text beside the document's. */
import { describe, expect, test } from 'bun:test'
import type { PlacedText } from '@nexgile/spec-editor'
import { translator } from '../../doc-files/words.ts'
import { around, isOurs, ownTexts, squashedPlace } from '../edits.ts'

const t = translator()

test('a version is ours by the message that we give each of them, and by nothing that a person writes', () => {
  for (const version of [1, 27, 1048]) expect(isOurs(t, t('specs.publishing.page.change', { version }))).toBe(true)
  expect(isOurs(t, t('specs.publishing.page.changeSpec'))).toBe(true)
  for (const said of ['', 'Fixed a typo', 'Version', t('specs.publishing.page.change', { version: 'x' }), ` ${t('specs.publishing.page.change', { version: 3 })}`, `${t('specs.publishing.page.change', { version: 3 })}, and a typo`]) expect([said, isOurs(t, said)]).toEqual([said, false])
})

describe('what is quoted of a paragraph', () => {
  const words = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ')

  test('a short one whole; a long one with the words around the change, cut between two words', () => {
    expect(around('The gate opens at six.', 18, 21)).toBe('The gate opens at six.')
    const from = words.indexOf('word100')
    const quote = around(words, from, from + 7)
    expect(quote).toMatch(/^…word\d+ .*\bword100\b.* word\d+…$/)
    expect(quote.length).toBeLessThanOrEqual(202)
    expect(words).toContain(quote.slice(1, -1))
    expect(around(words, 0, 5)).toMatch(/^word0 .* word\d+…$/)
    expect(around(words, words.length - 7, words.length)).toMatch(/^…word\d+ .* word199$/)
  })

  test('a change that is longer than the quote is cut, and so is a text without spaces; no sign is cut in two', () => {
    const quote = around(words, 0, words.length)
    expect(quote).toStartWith('word0 ')
    expect(quote.length).toBeLessThanOrEqual(402)
    for (const text of ['x'.repeat(5000), '🚀'.repeat(2500), '漢'.repeat(5000)]) {
      const cut = around(text, 2001, 2003)
      expect(cut.length).toBeLessThanOrEqual(402)
      expect(cut.length).toBeGreaterThan(20)
      expect(cut.isWellFormed()).toBe(true)
      expect(cut).not.toContain('\uFFFD')
    }
  })
})

describe('the document beside the page', () => {
  const block = (text: string, over: Partial<PlacedText> = {}): PlacedText => ({ text, positions: [...text, ''].map((_, i) => 10 + i), fingerprint: 'x', textual: true, suggestions: true, topLevel: true, hidden: false, ...over })

  test('a paragraph as the page has it: one space for many, no line breaks, no pictures; each character knows its place', () => {
    const squashed = squashedPlace(block('  Pay\n within\u00a0 \uFFFC30 days. '))
    expect(squashed.text).toBe('Pay within 30 days.')
    const original = '  Pay\n within\u00a0 \uFFFC30 days. '
    for (const [i, c] of [...squashed.text].entries()) if (c !== ' ') expect(original[squashed.positions[i]! - 10]).toBe(c)
    expect(squashed.positions).toHaveLength(squashed.text.length + 1)
    // behind the last character, not behind the space after it
    expect(squashed.positions.at(-1)).toBe(squashed.positions.at(-2)! + 1)
    expect(squashedPlace(block('')).positions).toEqual([10])
    expect(squashedPlace(block(' \n ')).text).toBe('')
    expect(squashedPlace(block('Ready:  yes', { textual: false, positions: [4] }))).toMatchObject({ text: 'Ready: yes', positions: [4] })
  })

  test('a task on the page has its box, its number and its state around the text of the document', () => {
    const live = ['Build the gate', 'Paint it (twice)', '☐ is an empty box', '3 bricks'].map((text) => block(text))
    expect(ownTexts(['☐ 1. Build the gate', '☒ 1.2 Paint it (twice)', '☐ 2. Build the gate (optional)', '☐ is an empty box', '☐ 3 bricks', '☐ 4. Nowhere (now)', 'Plain'], live)).toEqual([
      { text: 'Build the gate', before: 5 },
      { text: 'Paint it (twice)', before: 6 },
      { text: 'Build the gate', before: 5 },
      { text: '☐ is an empty box', before: 0 },
      { text: '3 bricks', before: 2 },
      { text: 'Nowhere (now)', before: 5 },
      { text: 'Plain', before: 0 },
    ])
  })

  test('a numbered line of a list with marks has its number before the text of the document (SCP-10)', () => {
    const live = ['THE shop SHALL refund it', '7. is how this one begins'].map((text) => block(text))
    expect(ownTexts(['12. THE shop SHALL refund it', '7. is how this one begins', '3) THE shop SHALL do what nobody has now'], live)).toEqual([
      { text: 'THE shop SHALL refund it', before: 4 },
      { text: '7. is how this one begins', before: 0 },
      { text: 'THE shop SHALL do what nobody has now', before: 3 },
    ])
  })
})
