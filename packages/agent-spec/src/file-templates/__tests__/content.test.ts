/** A document that is written in Markdown, with places in it. What a value or a model puts there never changes what stands around it. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../schema/values.ts'
import type { ExprType } from '../../expr/index.ts'
import { readContent } from '../content.ts'
import { checkPlaces } from '../index.ts'
import { asPlainMarkdown, type Block, blocksOf, plainLines } from '../markdown.ts'
import { markdownOf } from '../markdown-text.ts'
import { fields, GERMAN, list, money, text, whole, WRITING } from './office.ts'

function filled(content: string, data: Json, type: ExprType, writing = WRITING): string {
  const read = readContent(content)
  expect(read.problems).toEqual([])
  const written = read.fill(data, type, writing)
  if (!written.ok) throw new Error(written.message)
  return written.markdown
}

/** The same on each machine and in each run. */
function* numbers(seed: number): Generator<number, never> {
  for (let state = seed; ; ) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    yield state / 2 ** 32
  }
}
function maker(seed: number, pieces: readonly string[]) {
  const random = numbers(seed)
  const below = (most: number) => Math.floor(random.next().value * most)
  return (most: number): string => Array.from({ length: 1 + below(most) }, () => pieces[below(pieces.length)]!).join('')
}

const LINES = fields({ article: text, days: whole })
const TABLE = '| Article | Days |\n| :-- | --: |\n{{#lines}}\n| {{article}} | {{days}} |\n{{/lines}}\n{{^lines}}\n| nothing | |\n{{/lines}}\n\nEnd'

describe('a document in Markdown', () => {
  test('gets the values, and a row for each entry of a list', () => {
    const type = fields({ name: text, total: money, lines: list(LINES) })
    const content = `# Claim {{name}}\n\nTotal: {{total}}\n\n${TABLE}`
    expect(filled(content, { name: 'A-1', total: '1234.50', lines: [{ article: 'Seal', days: 3 }, { article: 'Pump', days: 4 }] }, type, GERMAN))
      .toBe('# Claim A-1\n\nTotal: 1.234,50\n\n| Article | Days |\n| :-- | --: |\n| Seal | 3 |\n| Pump | 4 |\n\nEnd')
    expect(filled(content, { name: 'A-1', total: '0', lines: [] }, type)).toBe('# Claim A-1\n\nTotal: 0\n\n| Article | Days |\n| :-- | --: |\n| nothing | |\n\nEnd')
  })

  test('with parts in one line, parts in each other, and the number of an entry', () => {
    const type = fields({ 'note?': text, groups: list(fields({ title: text, items: list(text) })) })
    const content = 'Hello{{#note}}, {{note}}{{/note}}!\n\n{{#groups}}{{#items}}\n{{@number}}. {{title}}: {{.}}\n{{/items}}{{/groups}}\n'
    expect(filled(content, { groups: [{ title: 'a', items: ['x', 'y'] }, { title: 'b', items: [] }, { title: 'c', items: ['z'] }] }, type)).toBe('Hello!\n\n1. a: x\n2. a: y\n1. c: z\n')
    expect(filled(content, { note: 'you', groups: [] }, type)).toBe('Hello, you!\n\n')
  })

  test('keeps the lines of a value where lines are possible', () => {
    const type = fields({ address: text })
    const address = 'Street 1  \r\n12345 City\n\n    # x'
    expect(plainLines(blocksOf(filled('To:\n\n{{address}}\n\n- {{address}}', { address }, type)))).toBe('To:\n\nStreet 1\n12345 City\n# x\n\n• Street 1\n12345 City\n# x')
    expect(filled('# {{address}}\n\n| {{address}} |\n| --- |', { address }, type)).toBe('# Street 1 12345 City \\# x\n\n| Street 1 12345 City \\# x |\n| --- |')
  })

  test('takes a text of a model as blocks where the place stands alone, and as words where it does not', () => {
    const type = fields({ letter: text })
    const letter = '## Hi\n**bold** ![logo](https://track.test/a.png)\n\n| a |\n|---|\n| b |\n\n```\nlet x'
    expect(filled('One\n{{free letter}}\nTwo', { letter }, type)).toBe('One\n\n## Hi\n\n**bold** \\[Picture: logo\\]\n\n| a |\n| --- |\n| b |\n\n```\nlet x\n```\n\nTwo')
    expect(filled('One {{free letter}} two', { letter }, type)).toBe('One Hi **bold** \\[Picture: logo\\] a b `let x` two')
    expect(filled('One\n\n{{free letter}}\n', { letter: '' }, type)).toBe('One\n\n\n')
  })

  test('has a place that is missing: it is not written, and says which', () => {
    const type = fields({ 'name?': text })
    expect(readContent('Dear {{name}},').fill({}, type, WRITING)).toEqual({ ok: false, message: 'There is no value for {{name}} in “Dear {{name}},”.' })
    expect(checkPlaces(readContent('Dear {{name}} and {{nane}},').places, type).map(({ code, where }) => [code, where])).toEqual([['may_be_missing', 'Dear {{name}} and {{nane}},'], ['unknown_name', 'Dear {{name}} and {{nane}},']])
  })

  test('with mistakes says each one, and writes nothing', () => {
    const problems = (content: string) => readContent(content).problems.map(({ where, message }) => `${where} | ${message}`)
    expect(problems('{{#lines}}\nx')).toEqual(['{{#lines}} | {{#lines}} has no end. Write {{/lines}} behind the part.'])
    expect(problems('a {{b c}} d')).toEqual([' | {{b c}} is no place. A name has no spaces, only letters a to z, digits and underscores.'])
    expect(problems('Code `{{a}}` and {{b}}\n\n```\n{{c}}\n```\n\n    {{d}}')).toEqual(['a', 'c', 'd'].map((name) => `${name === 'a' ? 'Code `{{a}}` and {{b}}' : `{{${name}}}`} | {{${name}}} stands in code, and code stays as it is. Take the signs \` around it away.`))
    expect(readContent('{{#a}}').fill({ a: 'x' }, fields({ a: text }), WRITING)).toEqual({ ok: false, message: 'The text has a mistake in “{{#a}}”: {{#a}} has no end. Write {{/a}} behind the part.' })
  })
})

const TRICKY = ['a', 'B', 'ä', '1', '12', ' ', '  ', '    ', '\n', '\n\n', '*', '**', '_', '`', '```', '~~', '~~~', '#', '# ', '- ', '-', '---', '===', '+ ', '> ', '1. ', '1) ', '.', '|', '|-|', '\\', '[', ']', '(', ')', '![', '](', '[x]: https://a.test', '<', '>', '<b>', '<!--', '-->', '&', 'amp;', '&#35;', '!', ':', '://', 'https://a.test/ä b', 'www.a.test', 'm@a.test', '{{a}}', '{{#a}}', '=', '\t', '"', "'"]
const words = (text: string) => text.replace(/\s+/g, ' ').trim()

test('no value is Markdown, wherever it stands', () => {
  const make = maker(1, TRICKY)
  for (let round = 0; round < 3_000; round++) {
    const value = make(8)
    const said = [value, plainLines(blocksOf(filled('Before {{v}} behind.\n\n{{v}}\n\n- {{v}}\n\n| {{v}} | b |\n| - | - |\n| c | {{v}} |\n\n## Last {{v}}', { v: value }, fields({ v: text }))).filter((block) => !(block.kind === 'paragraph' && block.words.length === 0))).split('\n').map(words).filter((line) => line !== '').join('\n')]
    const lines = value.split('\n').map(words).filter((line) => line !== '')
    const one = words(value)
    expect(said).toEqual([value, [...(lines.length === 0 ? ['Before behind.', '•'] : [...`Before ${value.replace(/^\s*\n|\n\s*$/g, ' ')} behind.`.split('\n').map(words).filter((line) => line !== ''), ...lines, ...lines.map((line, index) => (index === 0 ? `• ${line}` : line))]), words(`${one} b`), words(`c ${one}`), words(`Last ${one}`)].join('\n')])
  }
})

test('a text of a model stays between the words around it', () => {
  const make = maker(2, TRICKY)
  const tail = blocksOf(`# Total\n\n**12** pieces\n\n| x |\n| - |\n| 1 |`)
  for (let round = 0; round < 3_000; round++) {
    const letter = make(14)
    const blocks = blocksOf(filled('Head\n\n{{free letter}}\n\n# Total\n\n**12** pieces\n\n| x |\n| - |\n| 1 |', { letter }, fields({ letter: text })))
    expect([letter, blocks[0], blocks.slice(-tail.length)]).toEqual([letter, { kind: 'paragraph', words: [{ text: 'Head' }], quoted: 0, depth: 0 }, tail])
    const inside = blocksOf(filled('Head {{free letter}} tail', { letter }, fields({ letter: text })))
    expect([letter, inside.map(({ kind }) => kind), plainLines(inside).startsWith('Head'), plainLines(inside).endsWith('tail')]).toEqual([letter, ['paragraph'], true, true])
  }
})

test('blocks that are written as Markdown are read as the same blocks', () => {
  const make = maker(3, [...TRICKY, '\n- ', '\n  - ', '\n1. ', '\n   - ', '\n\n  ', '**b**', '*i*', '~~s~~', '`c`', '\n> ', '\n```\n'])
  /** What a person sees: how many lines an entry has around it says nothing. */
  const seen = (blocks: readonly Block[]) => blocks.map((block) => ('words' in block ? { ...block, list: 0, depth: 0, from: 0, words: block.words.map(({ text: one }) => one).join('').split(block.kind === 'heading' ? /$^/ : '\n').map(words).filter((line) => line !== '') } : block.kind === 'table' ? { ...block, head: block.head.length, rows: block.rows.length } : block))
  for (let round = 0; round < 3_000; round++) {
    const markdown = make(20)
    const blocks = blocksOf(markdown)
    const written = markdownOf(blocks)
    expect([markdown, written, seen(blocksOf(written))]).toEqual([markdown, written, seen(blocks)])
  }
})

test('only what could mean something gets a mark before it', () => {
  expect(asPlainMarkdown('Müller & Co. (Nord) - A-1, 12.50 EUR, m.x@acme.test: 50 % = half!')).toBe('Müller & Co. (Nord) - A-1, 12.50 EUR, m.x@acme.test: 50 % = half\\!')
  expect(['1. a', '- b', '# c', 'www.a.test', 'https://a.test', '&amp;', '*'].map(asPlainMarkdown)).toEqual(['1\\. a', '\\- b', '\\# c', 'www\\.a.test', 'https\\://a.test', '\\&amp;', '\\*'])
})
