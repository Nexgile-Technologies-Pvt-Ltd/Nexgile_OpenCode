/** Parts of another length, and parts that share the end of the one before (#1997). */
import { describe, expect, test } from 'bun:test'
import { type Cutting, partsOfDocument, wordsOf } from '../index.ts'

const parts = (body: string, cutting?: Cutting) => partsOfDocument({ body }, cutting).parts
const SENTENCES = Array.from({ length: 200 }, (_, i) => `This is sentence number ${i + 1} of the text.`)
const LONG = `# One\n\n${SENTENCES.join(' ')}\n\n# Two\n\nShort end.\n`

describe('the length of a part', () => {
  test.each([200, 500, 800, 1_600, 4_000])('%i letters: none is longer, and nothing is lost or doubled', (length) => {
    const cut = parts(LONG, { length, shared: 0 })
    expect(Math.max(...cut.map(({ text }) => text.length))).toBeLessThanOrEqual(length)
    expect(cut.map(({ text }) => text).join(' ')).toBe(`${SENTENCES.join(' ')} Short end.`)
    expect(cut.length).toBeGreaterThanOrEqual(Math.ceil(SENTENCES.join(' ').length / length))
  })
  test('without settings it is as it always was', () => {
    expect(parts(LONG)).toEqual(parts(LONG, { length: 1_600, shared: 0 }))
  })
})

describe('what two parts share', () => {
  test.each([[800, 100], [800, 400], [200, 100], [1_600, 1]])('%i letters, %i of them shared: whole sentences, and never more than a part has room for', (length, shared) => {
    const cut = parts(LONG, { length, shared }).filter(({ place }) => place === 'One')
    for (const [at, { text }] of cut.entries()) {
      expect(text.length).toBeLessThanOrEqual(length + 1)
      if (at === 0 || shared < 60) continue
      const first = /^This is sentence number \d+ of the text\./.exec(text)?.[0]
      expect(first).toBeDefined()
      expect(cut[at - 1]!.text).toContain(first!)
    }
    // whatever is shared, no word is missing
    const all = new Set(cut.flatMap(({ text }) => wordsOf(text)))
    for (let i = 1; i <= 200; i++) expect(all.has(String(i))).toBe(true)
  })
  test('nothing over a heading', () => {
    expect(parts(LONG, { length: 800, shared: 400 }).at(-1)).toEqual({ place: 'Two', text: 'Short end.' })
  })
  test('the rows of a table have its head and nothing of the rows before', () => {
    const table = `| Country | Days |\n|---|---|\n${Array.from({ length: 60 }, (_, i) => `| Land ${i} | ${i} |`).join('\n')}`
    const cut = parts(`# Terms\n\n${table}\n`, { length: 300, shared: 150 })
    expect(cut.length).toBeGreaterThan(3)
    for (let i = 0; i < 60; i++) expect(cut.filter(({ text }) => text.includes(`| Land ${i} |`))).toHaveLength(1)
    for (const { text } of cut) expect(text).toStartWith('| Country | Days |')
  })
  test('a text without a blank is cut all the same, and never through a sign', () => {
    const faces = '😀'.repeat(3_000)
    for (const cutting of [{ length: 200, shared: 100 }, { length: 201, shared: 99 }, { length: 200, shared: 0 }]) {
      const cut = parts(faces, cutting)
      expect(cut.length).toBeGreaterThan(20)
      for (const { text } of cut) expect(text.isWellFormed()).toBe(true)
    }
  })
})
