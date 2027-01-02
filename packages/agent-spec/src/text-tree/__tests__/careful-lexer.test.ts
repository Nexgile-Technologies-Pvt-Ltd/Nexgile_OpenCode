import { describe, expect, it } from 'bun:test'
import { Lexer, walkTokens } from 'marked'
import { blocksOf } from '../../file-templates/index.ts'
import { markdownTokens } from '../index.ts'

const deep = (text: string) => JSON.parse(JSON.stringify(markdownTokens(text)))

/** The same numbers each time, so a text that fails here fails again. */
function dice(seed: number): (most: number) => number {
  let state = seed
  return (most) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0
    return (state >>> 8) % most
  }
}
const PARTS = [
  '*', '**', '_', '__', '~~', '`', '``', '\\', '\\*', '\\`', '[', ']', '](', ')', '[a](b)', '[a][b]', '[b]', '<', '>', '<b>', 'https://a.test', 'word', 'x', ' ', ' ', '  \n', '\n', '\n\n', '\n---\n', '\n===\n', '\n  == \n', '\n- ', '\n> ', '\n# ',
  '\n| a | b |\n|---|---|\n| 1 | 2 |\n', '\n[b]: https://b.test "t"\n', '\n```\n', '1. ', '|', '!', '&amp;', 'ä', '🙂', '<!--', '-->', 'a@b.test', '    ', '\n## ', '\n~~~\n', '\n* ',
]

describe('the tokens of a Markdown text', () => {
  it('are those of marked for a text that somebody wrote', () => {
    const text = [
      '# Terms *of* **payment**', '', 'An __important__ ~~old~~ text with `*code*`, 2 * 3 * 4 and snake_case_words, ***both***, **bold with *more* in it**.', '',
      '- one', '  - two *deep*', '    1. three', '', '> a quote', '> > in a quote', '', '| a | b |', '|---|:-:|', '| *x* | ~y~ |', '', '```ts', 'a * b * c', '```', '', '[a *link*](https://example.com) and ![a picture](b.png)', '', '---', '', '**not closed',
    ].join('\n')
    expect(deep(text)).toEqual(JSON.parse(JSON.stringify(new Lexer({ gfm: true }).lex(text))))
  })

  it('come at once for signs that nothing closes, and what stands before them keeps its look', () => {
    for (const sign of ['**a ', '*a ', '_a ', '~~a ']) {
      const text = `**Bold** first. ${sign.repeat(16_000)}`
      const began = performance.now()
      const tokens = markdownTokens(text)
      // without a limit it is over a minute
      expect(performance.now() - began).toBeLessThan(5_000)
      let bold = 0
      walkTokens(tokens, ({ type }) => void (bold += type === 'strong' ? 1 : 0))
      expect(bold).toBe(1)
    }
  })

  it('come for a line of thousands of quotes and lists inside each other', () => {
    for (const sign of ['> ', '>', '- ', '1. ']) expect(blocksOf(`${sign.repeat(20_000)}the end`).length).toBeGreaterThan(0)
    let depth = 0
    walkTokens(markdownTokens(`${'>'.repeat(200)} the end`), ({ type }) => void (depth += type === 'blockquote' ? 1 : 0))
    expect(depth).toBe(50)
  })

  it('are those of marked for any row of signs', () => {
    const next = dice(7)
    for (let round = 0; round < 6_000; round++) {
      const text = Array.from({ length: 1 + next(24) }, () => PARTS[next(PARTS.length)]!).join('')
      // JSON, because the links of a text stand beside its tokens in the one and in the other
      expect([text, JSON.stringify(markdownTokens(text))]).toEqual([text, JSON.stringify(new Lexer({ gfm: true }).lex(text))])
    }
  })
  it('are those of marked for a long text without a space, with an address at any place', () => {
    for (let at = 490; at < 512; at++) {
      for (const inside of ['https://a.test/b', 'www.a.test', 'mia@acme.test', '**x**', '🙂', '[a](b)']) {
        const text = `${'你好'.repeat(at).slice(0, at)}${inside}${'，再见'.repeat(300)}`
        expect([at, inside, deep(text)]).toEqual([at, inside, JSON.parse(JSON.stringify(new Lexer({ gfm: true }).lex(text)))])
      }
    }
  })
  it('come at once for a long run of what marked hides one by one', () => {
    // marked itself takes seven seconds for the first of them
    for (const run of ['\\', '\\*', '`a` ', '[a](b) ', '[a](b)', '<b>', '[b] ', '!', '<!--', 'x\n', '\n- ']) {
      const text = `[b]: https://b.test\n\n${run.repeat(256_000 / run.length)}`
      const from = performance.now()
      markdownTokens(text)
      expect([run, performance.now() - from < 3_000]).toEqual([run, true])
    }
  })
})
