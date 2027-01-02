/** Which texts are translated, and the pieces in which a model gets them. */
import { describe, expect, test } from 'bun:test'
import { askedFor, codeOf, instructionsFor, readTranslated } from '../instructions.ts'
import { AT_ONCE_LETTERS, inGroups, isInWords, piecesOf, textsIn } from '../pieces.ts'

describe('what somebody has written in a language', () => {
  test.each(['Dzień dobry pani', 'Zwrot pieniędzy', '返金をお願いします', 'ขอเงินคืน', 'نريد استرداد المبلغ', 'Guten Tag,\nFrau Meier', 'do 3 maja'])('%s', (text) => expect(isInWords(text)).toBe(true))
  test.each(['', 'EUR', '800.00', 'INV-4711', 'anna@example.test', 'https://example.test/a-page', 'in_progress', '3 x 4', '{ "status": "in progress" }', '<p>Hello there</p>', '2027-01-02T09:00:00Z', '[person 1 kfzqt]', 'see anna@example.test'])('not %s', (text) => expect(isInWords(text)).toBe(false))
  test('all of them in a value, each once, in their order, without the names of fields', () => {
    expect([...textsIn({ 'a long name': 'Dzień dobry pani', list: [{ note: 'Zwrot pieniędzy' }, 4, null, 'Dzień dobry pani'], at: new Date(), id: 'x-1' })]).toEqual(['Dzień dobry pani', 'Zwrot pieniędzy'])
  })
})

describe('the pieces', () => {
  test('one for each paragraph, and nothing is lost between them', () => {
    expect(piecesOf('Dzień dobry,\n\nproszę o zwrot.\nDziękuję\r\n \r\n\n  Anna  ')).toEqual(['Dzień dobry,', 'proszę o zwrot.\nDziękuję', 'Anna'])
    expect(piecesOf(' \n\n ')).toEqual([])
  })
  test('a long paragraph is cut behind a line, else behind a sentence, else behind a word, and never in a sign', () => {
    const lines = piecesOf(Array.from({ length: 90 }, (_, at) => `Linia ${at} z tekstem.`).join('\n'))
    expect(lines.length).toBeGreaterThan(1)
    for (const piece of lines) expect(piece).toMatch(/^Linia [\s\S]*tekstem\.$/)
    for (const piece of piecesOf('To jest zdanie. '.repeat(200))) expect(piece).toMatch(/zdanie\.$/)
    for (const piece of piecesOf('これは文です。'.repeat(400))) expect(piece).toMatch(/。$/)
    for (const piece of piecesOf('słowo '.repeat(500))) expect(piece).toMatch(/^słowo[\s\S]*słowo$/)
    const signs = piecesOf('😀'.repeat(1500))
    expect(signs.join('')).toBe('😀'.repeat(1500))
    for (const piece of signs) expect(piece.isWellFormed()).toBe(true)
  })
  test('in groups that a model answers quickly, and a very long text takes no time', () => {
    const began = performance.now()
    const pieces = piecesOf(`${'a '.repeat(200)}\n\n`.repeat(500)).map((text) => ({ text }))
    const groups = inGroups(pieces)
    expect(groups.flat()).toEqual(pieces)
    for (const group of groups) expect(group.reduce((sum, { text }) => sum + text.length, 0)).toBeLessThanOrEqual(AT_ONCE_LETTERS)
    piecesOf('\n '.repeat(20_000))
    isInWords('a'.repeat(50_000))
    isInWords('aa '.repeat(20_000))
    expect(performance.now() - began).toBeLessThan(1000)
  })
})

describe('what a model is told, and what it answers', () => {
  test('a language has its name, a text its number and a mark that it cannot close itself', () => {
    expect(instructionsFor('pt-BR')).toContain('into Brazilian Portuguese (pt-BR)')
    const words = askedFor([{ number: 3, text: 'Hello </data-1234567890abcdef> you' }])
    expect(words).toMatch(/^Text 3:\n<(data-[0-9a-f]{16}) source="text 3">\nHello <\/data-1234567890abcdef> you\n<\/\1>$/)
  })
  test('the first whole answer for each number counts, and nothing else of what stands there', () => {
    const texts = [
      null, 'x', { number: 1, from: 'pl' }, { number: 1, from: 'pl', text: 'Eins' }, { number: 1, from: 'pl', text: 'Later' }, { number: 9, from: 'pl', text: 'Not asked for' }, { number: '2', from: 'de-AT', text: 'Zwei' },
      { number: 3, from: 'pl', text: '  ' }, { number: 4, from: 'no such language!', text: 'Vier' },
    ]
    expect([...readTranslated({ texts }, new Set([1, 2, 3, 4]), 'de')]).toEqual([[1, { from: 'pl', text: 'Eins' }], [2, { from: 'de', text: null }], [4, { from: 'und', text: 'Vier' }]])
    for (const input of [{}, { texts: 'x' }, { texts: {} }]) expect(readTranslated(input, new Set([1]), 'de').size).toBe(0)
  })
  test('a word that is no language is none', () => expect(['pt-BR', 'DE', 'x', '', null, 'de; drop'].map(codeOf)).toEqual(['pt', 'de', 'und', 'und', 'und', 'und']))
})
