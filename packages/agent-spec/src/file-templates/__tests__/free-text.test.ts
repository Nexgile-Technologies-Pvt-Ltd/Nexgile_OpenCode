/** What models and people write without looking at the rules of Markdown, and what they mean by it. */
import { describe, expect, test } from 'bun:test'
import { asPlainMarkdown, type Block, blocksOf, plainLines, type Words } from '../markdown.ts'
import { markdownOf } from '../markdown-text.ts'
import { wordsOfMath } from '../math.ts'

const free = (text: string): Block[] => blocksOf(text, { isFree: true })
const lines = (text: string): string => plainLines(free(text))
/** Each block in one line, with its kind and with the letters that differ from the others. */
const letters = ({ text, bold, italic, struck, underlined, code, up, down }: Words): string =>
  [[bold, 'b'], [italic, 'i'], [struck, 's'], [underlined, 'u'], [code, 'code'], [up, 'up'], [down, 'down']].reduce((inside, [is, name]) => (is ? `<${name}>${inside}</${name}>` : inside), text)
const inside = (words: readonly Words[]): string => words.map(letters).join('')
const shown = (text: string): string[] =>
  free(text).map((block) => {
    switch (block.kind) {
      case 'heading': return `h${block.level} ${inside(block.words)}`
      case 'paragraph': return `${'>'.repeat(block.quoted)}${' '.repeat(block.depth)}${inside(block.words)}`
      case 'entry': return `${' '.repeat(block.depth)}${block.isNumbered ? `${block.from}.` : '-'} ${inside(block.words)}`
      case 'code': return `${' '.repeat(block.depth)}code ${block.text}`
      case 'line': return '---'
      case 'table': return `${' '.repeat(block.depth)}table ${[block.head, ...block.rows].map((row) => row.map(inside).join(' | ')).join(' / ')}`
    }
  })

describe('lines', () => {
  test('of an address stay lines, and of a text that a program has broken they become one', () => {
    expect(shown('Jane Example\nExample Street 1\n12345 Example Town')).toEqual(['Jane Example\nExample Street 1\n12345 Example Town'])
    const sentence = 'The pump of the second line was repaired on Monday, and since then it has run without a stop, as the record of the plant shows for each of the days until today.'
    const broken = sentence.replace(/(.{1,60})(?: |$)/g, '$1\n').trim()
    expect(broken.split('\n').length).toBe(3)
    expect(shown(broken)).toEqual([sentence])
    // by the rules both are one line: so a text of the package stays as its author knows it
    expect(plainLines(blocksOf('a\nb'))).toBe('a b')
  })
  test('with two spaces or a stroke at the end are not broken twice', () => {
    expect(shown('a  \nb\\\nc<br>d')).toEqual(['a\nb\nc\nd'])
  })
  test('of three strokes under a sentence are a line, and no heading', () => {
    expect(shown('That is all.\n---\nNext')).toEqual(['That is all.', '---', 'Next'])
    expect(shown('Report\n===')).toEqual(['h1 Report'])
  })
})

describe('points', () => {
  test('have the signs that people copy', () => {
    expect(shown('• one\n•two\n\t◦ deeper\n▪ three')).toEqual(['- one', '- two', ' - deeper', '- three'])
    expect(shown('– one\n– two')).toEqual(['- one', '- two'])
  })
  test('are not each dash at the beginning of a line', () => {
    expect(shown('He said:\n— never')).toEqual(['He said:\n— never'])
    expect(shown('● done\n○ open')).toEqual(['● done\n○ open'])
  })
  test('without words, as the end of an answer that was cut, are left out', () => {
    expect(shown('- one\n-')).toEqual(['- one'])
  })
  test('that say what is done have one sign for it, also with room between them', () => {
    expect(shown('- [x] One\n\n- [ ] Two\n\n  More\n\n1. [X] three')).toEqual(['- ☑ One', '- ☐ Two', ' More', '1. ☑ three'])
  })
})

describe('what stands around a text', () => {
  test('is not a part of it: one fence around everything', () => {
    expect(shown('```markdown\n# Offer\n\n```js\na\n```\n\nEnd\n```')).toEqual(['h1 Offer', 'code a', 'End'])
    // an answer that was cut, and a program in the text
    expect(shown('```md\n# Offer\n\nText')).toEqual(['h1 Offer', 'Text'])
    expect(shown('```js\n# no heading\n```')).toEqual(['code # no heading'])
    expect(shown('```markdown\n# a\n```\n\nAnd this is how it looks.')).toEqual(['code # a', 'And this is how it looks.'])
  })
  test('is not a part of it: what a program for websites wants to know', () => {
    expect(shown('---\ntitle: "The offer"\ndate: 2027-01-02\ntags:\n  - a\n---\n\nText')).toEqual(['h1 The offer', 'Text'])
    expect(shown('---\ntitle: x\n---\n# Its own title')).toEqual(['h1 Its own title'])
    expect(shown('---\n\nNote: a line before it\n\n---')).toEqual(['---', 'Note: a line before it', '---'])
  })
  test('is a heading without its room, and one without words', () => {
    expect(shown('##Heading\n\n## \n\ntext')).toEqual(['h2 Heading', 'text'])
    // a word with one sign before it is a word
    expect(shown('#backlog is long')).toEqual(['#backlog is long'])
  })
  test('is a callout: its sign says it in every language', () => {
    expect(shown('> [!WARNING]\n> Hot.\n\n> [!note] Read this')).toEqual(['>⚠ Hot.', '>ℹ Read this'])
  })
  test('is a word and, under it, what it means', () => {
    expect(shown('Term\n: what it means')).toEqual(['Term\nwhat it means'])
  })
})

describe('signs of Markdown in a sentence', () => {
  test('that are products, files, paths and about so many stay there', () => {
    for (const text of ['2*3*4 = 24', 'a*b*c', '__init__.py', 'snake_case_name', '~5 € to ~6 €', 'C:\\Users\\name', '$HOME/$USER', 'It costs $5 and $10.', '5 ^ 3', 'a^b', 'x < y > z', 'if (a<b && c>d)', '^ up']) expect(lines(text)).toBe(text)
  })
  test('that strike out need two strokes, and with one they put a sign below the line', () => {
    expect(shown('~~old~~ H~2~O, x^2^, x^{10}, 10^6, m^2')).toEqual(['<s>old</s> H<down>2</down>O, x<up>2</up>, x<up>10</up>, 10<up>6</up>, m<up>2</up>'])
  })
  test('in code stay what they are', () => {
    expect(shown('`$a$ x^2^ <b>c</b> &amp;`')).toEqual(['<code>$a$ x^2^ <b>c</b> &</code>'])
    expect(shown('```\n• a\n##b\n$x$\n```')).toEqual(['code • a\n##b\n$x$'])
  })
})

describe('a formula', () => {
  test('is read as words, where its signs are known', () => {
    expect(shown('The margin is $\\frac{p - c}{p} \\times 100$ and \\(a^2 + b^2 = c^2\\).')).toEqual(['The margin is (p − c)/p × 100 and a<up>2</up> + b<up>2</up> = c<up>2</up>.'])
    expect(shown('$$\\sum_{i=1}^{n} x_i = 1{,}234.50$$')).toEqual(['∑<down>i=1</down><up>n</up> x<down>i</down> = 1,234.50'])
    const plain = (latex: string) => wordsOfMath(latex)?.map(({ text }) => text).join('')
    expect(['\\sqrt{2}', '\\alpha \\leq \\beta', '\\text{net price} \\cdot 1.19', '-5', '\\frac{a}{b+1}', '2\\frac{1}{2}', '\\log_2 x', '\\max(a,b)', '\\ln{x}'].map(plain)).toEqual(['√2', 'α ≤ β', 'net price · 1.19', '−5', 'a/(b + 1)', '2\u00a01/2', 'log2 x', 'max(a,b)', 'ln x'])
  })
  test('with something unknown stays as it was written: a wrong one is worse', () => {
    for (const latex of ['\\unknown{x}', '\\begin{matrix}1 & 2\\end{matrix}', '\\frac{1', 'a}', 'x^{y^2}']) expect(wordsOfMath(latex)).toBeNull()
    expect(lines('See $\\unknown{x}$ here')).toBe('See $\\unknown{x}$ here')
  })
})

describe('footnotes', () => {
  test('get little numbers in the order of the text, and say their words at its end', () => {
    expect(shown('Sales rose.[^b] Costs fell.[^a] Again.[^b]\n\n[^a]: Without one-offs.\n    Two lines.\n[^b]: **Report**, page 4')).toEqual([
      'Sales rose.<up>1</up> Costs fell.<up>2</up> Again.<up>1</up>', '---', '<up>1</up> <b>Report</b>, page 4', '<up>2</up> Without one-offs.\nTwo lines.',
    ])
  })
  test('without words stay as they were typed', () => {
    expect(lines('As said.[^1]')).toBe('As said.[^1]')
  })
})

describe('HTML', () => {
  test('of a whole page part is what it shows', () => {
    expect(shown('<h2>Title</h2>\n<p>A <b>bold</b> word.</p>\n<ol start="3"><li>c</li><li>d</li></ol>\n<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x|y</td></tr></table>')).toEqual(['h2 Title', 'A <b>bold</b> word.', '3. c', '3. d', 'table A | B / 1 | x|y'])
    expect(shown('<details>\n<summary>More</summary>\n\nHidden.\n\n</details>')).toEqual(['<b>More</b>', 'Hidden.'])
  })
  test('in a sentence and in a cell is what it means', () => {
    expect(shown('a<br>b <u>c</u> m<sup>2</sup> <span style="color:red">red</span> <a href="https://x.test/p">there</a> <!-- no -->')).toEqual(['a\nb <u>c</u> m<up>2</up> red there (https://x.test/p)'])
    expect(shown('| a |\n|-|\n| one<br/>two |')).toEqual(['table a / one\ntwo'])
  })
  test('that runs something, or is not known, is a text', () => {
    for (const text of ['<script>alert(1)</script>', '<iframe src="https://x.test"></iframe>', '<your name>', '<thinking>']) expect(lines(text)).toBe(text)
    // one that has no end is what somebody typed
    expect(lines('press <b> now')).toBe('press <b> now')
    expect(lines('<img src="https://x.test/p.png" onerror="x()" alt="A pump">')).toBe('[Picture: A pump]')
  })
})

test('a value beside a free text is never read in this way', () => {
  for (const value of ['<br>', '$x^2$', 'H~2~O', '[^1]', '• a', '<b>x</b>', '&copy;', '~~a~~', '---']) expect(plainLines(blocksOf(`Before ${asPlainMarkdown(value)}.`))).toBe(`Before ${value}.`)
})

describe('written as Markdown again', () => {
  const again = (text: string): string => markdownOf(free(text))
  test('letters inside of each other stay', () => {
    expect(again('**CO~2~ emissions** of *a **b** c*')).toBe('**CO<sub>2</sub> emissions** of *a **b** c*')
    expect(again('| `a \\| b` | ***x^2^*** |\n|-|-|\n| one<br>two | |')).toBe('| `a \\| b` | ***x<sup>2</sup>*** |\n| --- | --- |\n| one<br>two |  |')
    expect(again('1. a\n\n   ```\n   b\n   ```\n2. c')).toBe('1. a\n\n   ```\n   b\n   ```\n\n2. c')
  })

  test('whatever it is made of, it says the same', () => {
    const PIECES = ['a', 'b c', '*', '**', '_', '`', '$', '^', '~', '~~', '\n', '\n\n', '- ', '1. ', '# ', '> ', '| a | b |\n|---|---|\n| 1 | 2 |\n', '<br>', '<b>', '</b>', '<sup>', '</sup>', '<u>', '</u>', '[x](y)', '[^1]', '\n[^1]: note\n', '\\', '&amp;', '&lt;', '<', '>', '    ', '```\n', '---\n', '• ', ': ', '[', ']', '5', 'x^2^', 'H~2~O', '|', 'https://a.test/b_c_d', '[x] ', '<table><tr><td>q</td></tr></table>', '<!-- c -->']
    let seed = 2112
    const chance = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most
    const seen = (blocks: readonly Block[]): string => plainLines(blocks).replace(/\s+/g, '')
    const wrong: string[] = []
    for (let count = 0; count < 4_000; count++) {
      const text = Array.from({ length: 2 + chance(8) }, () => PIECES[chance(PIECES.length)]).join('')
      const blocks = free(text)
      if (seen(blocksOf(markdownOf(blocks))) !== seen(blocks)) wrong.push(text)
    }
    expect(wrong).toEqual([])
  })
})
