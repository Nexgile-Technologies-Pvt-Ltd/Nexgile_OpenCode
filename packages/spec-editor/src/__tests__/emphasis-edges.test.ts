/** Markdown never shows the signs of an emphasis as words: what it has no form for is written with the marks outside the passage, or without it. */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { parseInline, writeInline } from '../inline.ts'
import { N } from '../nodes.ts'
import { baseSeed, seededRandom } from './corpus.ts'

interface Node { type: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[] }
const t = (text: string, ...marks: string[]): Node => ({ type: N.text, text, ...(marks.length ? { marks: marks.map((type) => (type === N.link ? { type, attrs: { href: 'https://shop.example/a' } } : { type })) } : {}) })
const written = (...nodes: Node[]) => writeInline(nodes, { eol: '\n' })
const wordsOf = (nodes: readonly Node[]) => nodes.map((node) => node.text ?? (node.type === N.image ? '￼' : '')).join('').replace(/\s+/g, '')

describe('the edges of an emphasis', () => {
  test.each([
    ['bold words that end with a colon, and a letter behind them', [t('User Story:', N.bold), t('As a customer')], '**User Story**:As a customer'],
    ['the same with the space that was there', [t('User Story:', N.bold), t(' As a customer')], '**User Story:** As a customer'],
    ['a letter, and bold words that begin with a bracket', [t('see'), t('(the rule)', N.bold), t(' and')], 'see(**the rule**) and'],
    ['only the colon is bold', [t('stopped'), t(':', N.bold), t(' As')], 'stopped: As'],
    ['the same with a letter behind it', [t('stopped'), t(':', N.bold), t('As')], 'stopped:As'],
    ['marked, struck out and italic words', [t('a '), t('one.', N.highlight), t('b'), t('"two"', N.strike), t('c'), t('three!', N.italic), t('d')], 'a ==one==.b"~~two~~"c*three*!d'],
    ['a space alone that is bold', [t('a'), t(' ', N.bold), t('b')], 'a b'],
    ['Chinese, which puts no space there', [t('注意：', N.bold), t('每人一张')], '**注意：**每人一张'],
  ])('%s', (_, nodes, markdown) => {
    const text = written(...nodes)
    expect(wordsOf(parseInline(text) as Node[])).toBe(wordsOf(nodes))
    expect(text).toBe(markdown)
  })

  test('an exclamation mark before a link makes no picture of it', () => {
    expect(written(t('Look!'), t('the rules', N.link))).toBe('Look\\![the rules](https://shop.example/a)')
    expect(written(t('Look! '), t('the rules', N.link))).toBe('Look! [the rules](https://shop.example/a)')
  })

  test('3,000 texts by chance: the words that come back are the words that were written', () => {
    const random = seededRandom(baseSeed())
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!
    const pieces = ['User Story', ':', 'a', ' ', ', ', '. ', '(', ')', '"', 'pay', '3', '重要', '：', '-', '*', '_', 'x_y', '!', '[', ']', '`', '~', '=', '\\']
    const marks = [[], [], [N.bold], [N.bold], [N.italic], [N.strike], [N.highlight], [N.bold, N.italic], [N.code], [N.link], [N.link, N.bold]]
    for (let turn = 0; turn < 3000; turn += 1) {
      const nodes = Array.from({ length: 1 + Math.floor(random() * 4) }, () => t(Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(pieces)).join(''), ...pick(marks)))
      for (const singleLine of [false, true]) {
        const text = writeInline(nodes, { eol: '\n', singleLine })
        expect(wordsOf(parseInline(text) as Node[]), `${JSON.stringify(nodes)} as ${text}`).toBe(wordsOf(nodes))
      }
    }
  })

  test('a paragraph whose space behind the bold words was deleted is the same after a round through Markdown', () => {
    const doc = { type: 'doc', content: [{ type: N.paragraph, content: [t('User Story:', N.bold), t('As a customer, I want my money.')] }] }
    const markdown = serializeSpecDoc(doc)
    expect(markdown).toContain('**User Story**:As a customer')
    expect(serializeSpecDoc(parseSpecMarkdown(markdown, 'feature').doc)).toBe(markdown)
  })
})
