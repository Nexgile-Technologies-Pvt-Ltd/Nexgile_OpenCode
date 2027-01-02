/** What a model writes, as blocks. Whatever it writes, nothing of it is an instruction to a program. */
import { describe, expect, test } from 'bun:test'
import { asPlainMarkdown, blocksOf, plainLines, runsLeft } from '../markdown.ts'

const words = (markdown: string) => blocksOf(markdown).map((block) => ('words' in block ? block.words : block))

describe('a text in Markdown', () => {
  test('is headings, paragraphs, lists, tables, code, quotes and lines', () => {
    expect(blocksOf('## H\n\na\nb\n\n- x\n\n  more\n  > deep\n\n> q\n> > qq\n\n```js\nlet a\n```\n\n***\n\n|a|b|\n|:-|-:|\n|1|2|')).toEqual([
      { kind: 'heading', level: 2, words: [{ text: 'H' }] }, { kind: 'paragraph', words: [{ text: 'a b' }], quoted: 0, depth: 0 }, { kind: 'entry', words: [{ text: 'x' }], depth: 0, list: 1, isNumbered: false, from: 1 },
      { kind: 'paragraph', words: [{ text: 'more' }], quoted: 0, depth: 1 }, { kind: 'paragraph', words: [{ text: 'deep' }], quoted: 1, depth: 1 }, { kind: 'paragraph', words: [{ text: 'q' }], quoted: 1, depth: 0 }, { kind: 'paragraph', words: [{ text: 'qq' }], quoted: 2, depth: 0 },
      { kind: 'code', text: 'let a', depth: 0 }, { kind: 'line' }, { kind: 'table', depth: 0, sides: ['left', 'right'], head: [[{ text: 'a' }], [{ text: 'b' }]], rows: [[[{ text: '1' }], [{ text: '2' }]]] },
    ])
  })

  test('has letters in each other, and a new line where somebody wants one', () => {
    expect(words('**a *b* ~~c~~** `d`  \ne')).toEqual([[{ bold: true, text: 'a ' }, { bold: true, italic: true, text: 'b' }, { bold: true, text: ' ' }, { bold: true, struck: true, text: 'c' }, { text: ' ' }, { code: true, text: 'd' }, { text: '\n' }, { text: 'e' }]])
  })

  test('says where a link goes and what a picture shows, and fetches neither', () => {
    expect(plainLines(blocksOf('[here](https://x.test/a?b=1&c=2), <https://y.test>, [m@x.test](mailto:m@x.test), ![photo &amp; more](https://z.test/p.png) ![](x)\n\n[x]: https://unused.test'))).toBe('here (https://x.test/a?b=1&c=2), https://y.test, m@x.test, [Picture: photo & more] [Picture]')
  })

  test('with the simple tags of HTML means what they say, and shows every other one as a text', () => {
    expect(plainLines(blocksOf('<script>alert(1)</script>\n\na <b>c</b> &lt;d&gt; &copy;'))).toBe('<script>alert(1)</script>\n\na c <d> ©')
    expect(words('a <b>c</b> <i onclick="x()">d</i>')).toEqual([[{ text: 'a ' }, { text: 'c', bold: true }, { text: ' ' }, { text: 'd', italic: true }]])
  })

  test('with lists that are not done yet says which entries are', () => {
    expect(plainLines(blocksOf('- [x] a\n- [ ] b\n\n7. c\n8. d'))).toBe('• ☑ a\n• ☐ b\n7. c\n8. d')
  })

  test('that is empty, or an entry that holds only a list, is no mistake', () => {
    expect([blocksOf(''), blocksOf('  \n\n ')]).toEqual([[], []])
    expect(plainLines(blocksOf('- - a\n-\n- | x |\n  |-|\n  | y |'))).toBe('• \n  • a\n• \n\nx\ny')
  })
})

test('a value between Markdown stays as it is, whatever is in it', () => {
  for (const value of ['1. a', '# h', '- x', '*a* _b_ `c` ~~d~~', '[a](b) ![c](d)', '| a | b |', '<b>&amp;</b>', 'a\\b', '> q', 'https://x.test', '+ y', '=== ---', '1) z', 'a\nb', '&copy;']) {
    expect(plainLines(blocksOf(`Before ${asPlainMarkdown(value)} behind`))).toBe(`Before ${value.replace('\n', ' ')} behind`)
    expect(plainLines(blocksOf(asPlainMarkdown(value)))).toBe(value.replace('\n', ' '))
  }
})

test('the direction of a text is that of its first letter', () => {
  expect(['مرحبا', '12. שלום x', 'a مرحبا', '日本', '', '42'].map(runsLeft)).toEqual([true, true, false, false, false, false])
})
