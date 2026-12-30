import { describe, expect, it } from 'bun:test'
import { Lexer, walkTokens } from 'marked'
import { blocksOf } from '../../file-templates/index.ts'
import { markdownTokens } from '../index.ts'

const deep = (text: string) => JSON.parse(JSON.stringify(markdownTokens(text)))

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
})
