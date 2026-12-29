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

describe('code in a text', () => {
  const textOf = (body: string, cutting?: Cutting) => parts(body, cutting).map(({ text }) => text).join('\n----\n')

  test('keeps the spaces and the empty lines that say what it means, and the text around it is as it always was', () => {
    const yaml = '```yaml\ngroups:\n  - read\n  - - edit\n    - files:   ^src/.*\\.sql$\n\n\tsteps:  ~~two~~\n```'
    expect(textOf(`# Modes\n\nWrite   it so:\n  and save it.\n${yaml}\nThen   start again.\n\n    A line that begins far in.\n`)).toBe(`Write it so:\nand save it.\n${yaml}\nThen start again.\nA line that begins far in.`)
  })

  test('a block in a list is written from its own beginning on', () => {
    expect(textOf('1.  Save it:\n\n    ```\n    if late:\n        pay()\n    ```\n')).toBe('1. Save it:\n```\nif late:\n    pay()\n```')
  })

  test('what looks like the end of a block and is none, and a line that only has code in it', () => {
    expect(textOf('````md\n```\n  a\n```\n  # no heading\n````\n\n# Two\n\n  b  c')).toBe('````md\n```\n  a\n```\n  # no heading\n````\n----\nb c')
    expect(textOf('```so``` is a sign.\n\n# Two\n\n  b  c')).toBe('```so``` is a sign.\n----\nb c')
  })

  test('a long one is cut between two lines, and the next part begins with the spaces of its first line', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `${'  '.repeat(1 + (i % 3))}step ${i + 1} of the plan`)
    const cut = parts(`\`\`\`\n${lines.join('\n')}\n\`\`\``, { length: 300, shared: 0 })
    expect(cut.length).toBeGreaterThan(4)
    expect(cut.map(({ text }) => text).join('\n').split('\n').slice(1, -1)).toEqual(lines)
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
