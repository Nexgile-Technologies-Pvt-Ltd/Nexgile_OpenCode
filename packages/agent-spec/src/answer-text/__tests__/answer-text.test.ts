import { describe, expect, test } from 'bun:test'
import { type Block, blocksOf, headsOf, holdsWords, type Inline, inlineOf, readOut, soFar, wayOf, wordsOf } from '../index.ts'

/** A short way to write what comes out: `<b>`, `<i>`, `<s>`, `<code>` and `[1]`. */
const shortInline = (parts: readonly Inline[]): string => parts.map((part) => {
  if (part.kind === 'text') return part.text
  if (part.kind === 'code') return `<code>${part.text}</code>`
  if (part.kind === 'source') return `[${part.number}]`
  const tag = { strong: 'b', emphasis: 'i', struck: 's', underlined: 'u', raised: 'up', lowered: 'down' }[part.kind]
  return `<${tag}>${shortInline(part.inside)}</${tag}>`
}).join('')
const short = (blocks: readonly Block[]): unknown[] => blocks.map((block) => {
  if (block.kind === 'line') return '---'
  if (block.kind === 'code') return { code: block.text }
  if (block.kind === 'list') return block.items.map(({ number, blocks: inside }) => [number ?? '-', ...short(inside)])
  if (block.kind === 'table') return { table: [block.head, ...block.rows].map((row) => row.map(shortInline)) }
  if (block.kind === 'quote') return { quote: short(block.blocks) }
  return block.kind === 'text' ? shortInline(block.inside) : { [block.kind]: shortInline(block.inside) }
})

describe('the words of an agent', () => {
  for (const [written, expected] of [
    ['EUR 480.00 is **on its way**.', 'EUR 480.00 is <b>on its way</b>.'],
    ['__very__ *soon*, _today_ ~~not~~', '<b>very</b> <i>soon</i>, <i>today</i> <s>not</s>'],
    ['**a *b* c**', '<b>a <i>b</i> c</b>'],
    ['Take `rm *.txt` and ``a ` b``', 'Take <code>rm *.txt</code> and <code>a ` b</code>'],
    ['Paid [source 1], see **the rule [source 12]**.', 'Paid [1], see <b>the rule [12]</b>.'],
    // these are no signs for anything
    ['2 * 3 * 4 = 24 and a * b', '2 * 3 * 4 = 24 and a * b'],
    ['snake_case_name and __init__.py', 'snake_case_name and __init__.py'],
    ['**not closed and *neither', '**not closed and *neither'],
    ['\\*so\\* it is', '*so* it is'],
    ['5 ** 2 ** 1', '5 ** 2 ** 1'],
    ['[1] and [source x]', '[1] and [source x]'],
    ['über_alles_ und _so_', 'über_alles_ und <i>so</i>'],
  ] as const) test(JSON.stringify(written), () => expect(shortInline(inlineOf(written))).toBe(expected))

  test('a link shows where it leads and is none, a picture is its words, and a script is letters', () => {
    expect(short(blocksOf('Open [your bank](https://evil.test/login "Bank") now.'))).toEqual(['Open your bank (https://evil.test/login) now.'])
    expect(short(blocksOf('![a cat](https://evil.test/pixel.gif?who=mia)'))).toEqual(['a cat (https://evil.test/pixel.gif?who=mia)'])
    expect(short(blocksOf('[https://acme.test](https://acme.test) ![](https://x.test/a.png)'))).toEqual(['https://acme.test https://x.test/a.png'])
    expect(short(blocksOf('[run](javascript:alert(1)) <script>alert(1)</script> <img src=x onerror=alert(1)>'))).toEqual(['run (javascript:alert(1)) <script>alert(1)</script> <img src=x onerror=alert(1)>'])
    // every part that comes out is text: there is no kind for a link, a picture or a program
    const kinds = new Set(blocksOf('[a](b) ![c](d) <a href="e">f</a> <iframe src="g"></iframe>').flatMap((one) => ('inside' in one ? one.inside.map(({ kind }) => kind) : [one.kind])))
    expect([...kinds]).toEqual(['text'])
  })
})

describe('what a model writes without looking at the rules', () => {
  test.each<[string, string]>([
    // a formula in words, with the signs that stay right when somebody copies them
    ['The margin is $\\frac{p - c}{p} \\times 100$.', 'The margin is (p − c)/p × 100.'],
    ['\\(a^2 + b^2 = c^2\\) and \\[E = mc^2\\]', 'a² + b² = c² and E = mc²'],
    ['$x_{max}$ and 10^2 m^2, x^2^, 2^{n+1}', 'x<down>max</down> and 10² m², x², 2ⁿ⁺¹'],
    ['$\\unknown{x}$', '$\\unknown{x}$'],
    ['It costs $5 and $10, or \\$7, for ~5 to ~10 pieces.', 'It costs $5 and $10, or $7, for ~5 to ~10 pieces.'],
    ['CO~2~ and 1^(st)', 'CO₂ and 1<up>st</up>'],
    // products and names
    ['2*3*4 = 24, f(x)*g(y)*2, and *so* it is', '2*3*4 = 24, f(x)*g(y)*2, and <i>so</i> it is'],
    ['a__b__c and __call__(x)', 'a__b__c and __call__(x)'],
    ['***Important***: *a **b** c*', '<b><i>Important</i></b>: <i>a <b>b</b> c</i>'],
    // HTML, of which only the words are left
    ['one<br>two<br/>three', 'one\ntwo\nthree'],
    ['<b>bold</b>, <i>it</i>, <u>under</u>, <s>gone</s>, m<sup>2</sup>, H<sub>2</sub>O, 1<sup>st</sup>', '<b>bold</b>, <i>it</i>, <u>under</u>, <s>gone</s>, m², H₂O, 1<up>st</up>'],
    ['<span style="color:red">red <span>and</span> blue</span><!-- nobody sees this -->', 'red and blue'],
    ['<a href="https://evil.test/login">your bank</a>', 'your bank (https://evil.test/login)'],
    ['<img src="https://evil.test/a.png" alt="A chart">', 'A chart (https://evil.test/a.png)'],
    ['a < b and <b>not closed, <unknown>x</unknown>', 'a < b and <b>not closed, <unknown>x</unknown>'],
    ['&copy; 2027 &ndash; 5&nbsp;&euro; &lt;b&gt;tag&lt;/b&gt; &nothing; `&amp;`', '© 2027 – 5\u00a0€ <b>tag</b> &nothing; <code>&amp;</code>'],
    // links
    ['[![Badge](https://a.test/b.svg)](https://a.test/build)', 'Badge (https://a.test/build)'],
    ['[it](https://a.test/x_(y)) and [that](<https://a.test/two words>)', 'it (https://a.test/x_(y)) and that (https://a.test/two words)'],
    ['<https://a.test/auto> and [mia@a.test](mailto:mia@a.test)', 'https://a.test/auto and mia@a.test'],
    ['Dear Ms Miller,\\\nthank you', 'Dear Ms Miller,\nthank you'],
  ])('%j', (written, expected) => expect(shortInline(inlineOf(written))).toBe(expected))

  test('footnotes: a little number, and what they say at the end', () => {
    expect(short(blocksOf('It rose by 12 %.[^a] It fell.[^b][^a]\n\n[^a]: Source: page 4.\n[^b]: Without costs.\n\n    More.\n\nEnd.'))).toEqual(['It rose by 12 %.¹ It fell.²\u202f¹', 'End.', '---', '¹ Source: page 4.', '² Without costs.', 'More.'])
    // what a note says has not come yet, or never does
    expect(short(blocksOf('So it is.[^1] And[^x]'))).toEqual(['So it is.¹ And[^x]'])
    expect(short(blocksOf('a[^1]\n\n[^1]: - one\n- two'))).toEqual(['a¹', '---', '¹ ', [['-', 'one'], ['-', 'two']]])
  })

  test('an address that stands at the end, by its name', () => {
    expect(short(blocksOf('[The rule][1] and [That][].\n\n[1]: https://a.test/one "Title"\n[that]: <https://a.test/two words>'))).toEqual(['The rule (https://a.test/one) and That (https://a.test/two words).'])
    // a list of what was read stays, and so do brackets that lead nowhere
    expect(short(blocksOf('It is so [1], [words][two] [source 1][source 2].\n\n[1]: https://a.test/one'))).toEqual(['It is so [1], [words][two] [1][2].', '[1]: https://a.test/one'])
  })

  test('boxes that say what is done, instead of a point', () => {
    const [list] = blocksOf('- [x] sent\n- [ ] **signed**\n- plain [x]\n1. [X] first')
    expect(short([list!])).toEqual([[['-', '☑ sent'], ['-', '☐ <b>signed</b>'], ['-', 'plain [x]']]])
    expect(list!.kind === 'list' && list!.items.map(({ hasBox }) => hasBox ?? false)).toEqual([true, true, false])
  })

  test('a quote holds lists, tables and quotes, and says what kind of note it is', () => {
    expect(short(blocksOf('> So:\n>\n> - a\n> - b\n>\n> > Deeper\n>\n> | a | b |\n> |---|---|\n> | 1 | 2 |'))).toEqual([{ quote: ['So:', [['-', 'a'], ['-', 'b']], { quote: ['Deeper'] }, { table: [['a', 'b'], ['1', '2']] }] }])
    expect(short(blocksOf('> [!NOTE]\n> Mind this.\n\n> [!warning] Hot\n> Really.'))).toEqual([{ quote: ['<b>Note</b>\nMind this.'] }, { quote: ['<b>Hot</b>\nReally.'] }])
  })

  test('a table: with lines in a cell, without the line under its heads, and with too short a one', () => {
    expect(short(blocksOf('| a | b |\n|---|---|\n| one<br>two | • x<br>• y |'))).toEqual([{ table: [['a', 'b'], ['one\ntwo', '• x\n• y']] }])
    expect(short(blocksOf('| a | b |\n| 1 | 2 |\n| 3 | 4 |'))).toEqual([{ table: [['a', 'b'], ['1', '2'], ['3', '4']] }])
    expect(short(blocksOf('| a | b | c |\n|---|--:|\n| 1 | 2 | 3 |'))).toEqual([{ table: [['a', 'b', 'c'], ['1', '2', '3']] }])
    // this is none
    expect(short(blocksOf('| a | b |\nWords'))).toEqual(['| a | b |\nWords'])
  })

  test('a whole part in HTML, and the whole answer in one block of code', () => {
    expect(short(blocksOf('<h2>Head</h2>\n<p>It is <b>so</b>.</p>\n<ul><li>One</li><li>Two</li></ul>\n\n<table><tr><th>A</th></tr><tr><td>1</td></tr></table>'))).toEqual([{ heading: 'Head' }, 'It is <b>so</b>.', [['-', 'One'], ['-', 'Two']], { table: [['A'], ['1']] }])
    expect(short(blocksOf('```html\n<h2>Head</h2>\n```'))).toEqual([{ code: '<h2>Head</h2>' }])
    expect(short(blocksOf('```markdown\n# Offer\n\nDear **customer**\n```'))).toEqual([{ heading: 'Offer' }, 'Dear <b>customer</b>'])
    expect(short(blocksOf('Here it is:\n```markdown\n# Offer\n```'))).toEqual(['Here it is:', { code: '# Offer' }])
    expect(short(blocksOf('Report\n===\n##Costs\n▪ one\n▪ two'))).toEqual([{ heading: 'Report' }, { heading: 'Costs' }, [['-', 'one'], ['-', 'two']]])
  })

  test('on which side a list, a quote and a table begin', () => {
    const ways = (text: string) => blocksOf(text).map((block) => wayOf(block))
    expect(ways('- النقطة\n- two\n\nx\n\n| 12 % | المنتج |\n|---|---|\n| 1 | a |\n\n> כן\n\ny\n\n- one\n\nz\n\n- 12')).toEqual(['rtl', 'ltr', 'rtl', 'rtl', 'ltr', 'ltr', 'ltr', undefined])
  })

  test('taken along, a little number stays one, and a line in a cell does not end the row', () => {
    expect(wordsOf('10<sup>2</sup> and x<sub>max</sub>, 1<sup>st</sup>')).toBe('10² and xₘₐₓ, 1^(st)')
    expect(wordsOf('| a | b |\n|--|--|\n| one<br>two | 3 |\n\n> Said\n> - so')).toBe('a\tb\none two\t3\n\nSaid\n\n- so')
  })
})

describe('an answer while it is still being written', () => {
  const seen = (text: string): unknown[] => short(blocksOf(soFar(text)))
  test.each<[string, unknown[]]>([
    ['The **ru', ['The <b>ru</b>']],
    ['The **rule*', ['The <b>rule</b>']],
    ['The **', ['The']],
    ['The ***very *', ['The <b><i>very</i></b>']],
    ['Take `rm *', ['Take <code>rm *</code>']],
    ['So [source 1', ['So']],
    ['So [source 1]', ['So [1]']],
    ['See [the ru', ['See the ru']],
    ['See [the rule](https://ex', ['See the rule']],
    ['One\n-', ['One']],
    ['One\n\n- [', ['One']],
    ['- [x] **do', [[['-', '☑ <b>do</b>']]]],
    ['One\n#', ['One']],
    ['One\n``', ['One']],
    ['One\n```pyth', ['One']],
    ['One\n```py\na = 1\n``', ['One', { code: 'a = 1' }]],
    ['| Invoice | To', [{ table: [['Invoice', 'To']] }]],
    ['| Invoice | Total |\n', [{ table: [['Invoice', 'Total']] }]],
    ['| Invoice | Total |\n|--', [{ table: [['Invoice', 'Total']] }]],
    ['| Invoice | Total |\n|---|---|\n| **INV', [{ table: [['Invoice', 'Total'], ['<b>INV</b>', '']] }]],
    ['> | a | b |\n> |-', [{ quote: [{ table: [['a', 'b']] }] }]],
    ['The margin is $\\frac{p', ['The margin is …']],
    ['The margin is \\(', ['The margin is …']],
    ['It costs $5 in C:\\Users', ['It costs $5 in C:\\Users']],
    ['m<su', ['m']],
    ['m<sup>2', ['m²']],
    ['a < b', ['a < b']],
    ['CO~2', ['CO']],
    ['```markdown\n# Of', [{ heading: 'Of' }]],
    ['', []],
  ])('%j', (text, expected) => expect(seen(text)).toEqual(expected))

  test('shows no sign that goes away again, and no word that goes back', () => {
    const text = '# The rule\n\nThe **whole rule** is *here* [source 1], and `code` too:\n\n1. One **thing**\n2. [x] Two\n   - in it\n\n| Invoice | Total |\n|:--|--:|\n| INV-1 | **480.00** |\n| INV-2 | 10 m<sup>2</sup> |\n\n> Said by *you*.\n\n```sql\nselect * from a\n```\n\nSee [our rules](https://acme.test/rules) and $\\frac{a}{b}$.'
    const words = (one: string): string => wordsOf(soFar(one)).replace(/ …$/, '').trimEnd()
    let before = ''
    for (let end = 1; end <= text.length; end++) {
      const now = words(text.slice(0, end))
      expect([text.slice(0, end), now.startsWith(before)]).toEqual([text.slice(0, end), true])
      expect(now.replace('select *', '')).not.toMatch(/[*`#\[\]<>$\\]|\|/)
      before = now
    }
    expect(before).toBe(wordsOf(text))
  })
})

describe('the blocks of an answer', () => {
  test('paragraphs keep their lines, headings and lines stand alone', () => {
    expect(short(blocksOf('One\ntwo\n\n\n# Head #\nthree\n---\nfour'))).toEqual(['One\ntwo', { heading: 'Head' }, 'three', '---', 'four'])
    expect(short(blocksOf('#hashtag\n\n   \n'))).toEqual(['#hashtag'])
    expect(short(blocksOf('')) ).toEqual([])
    expect(short(blocksOf('a\r\nb'))).toEqual(['a\nb'])
  })

  test('lists, also in each other, with an empty line between, and with more than one line', () => {
    expect(short(blocksOf('- one\n- two\n  goes on\n  - in it\n  - too\n- three\n\nAfter'))).toEqual([[['-', 'one'], ['-', 'two\ngoes on', [['-', 'in it'], ['-', 'too']]], ['-', 'three']], 'After'])
    expect(short(blocksOf('1. a\n\n2. b\n\n   more of b\n\n3) c'))).toEqual([[[1, 'a'], [2, 'b', 'more of b'], [3, 'c']]])
    expect(short(blocksOf('3. begins at three'))).toEqual([[[3, 'begins at three']]])
    // another kind of sign is another list
    expect(short(blocksOf('- a\n1. b'))).toEqual([[['-', 'a']], [[1, 'b']]])
    expect(short(blocksOf('-1 is less than 0\n+49 30 123'))).toEqual(['-1 is less than 0\n+49 30 123'])
    expect(short(blocksOf('* **bold** first\n* second'))).toEqual([[['-', '<b>bold</b> first'], ['-', 'second']]])
  })

  test('a table says by its heads of what it is, without marks, signs of sources and empty cells', () => {
    const [table] = blocksOf('| **Invoice** | | Total [source 2] | `net` |\n|--|--|--|--|\n| 1 | 2 | 3 | 4 |')
    expect(table!.kind === 'table' && headsOf(table)).toBe('Invoice, Total, net')
  })

  test('tables, with a line in a cell, and with too many and too few cells', () => {
    expect(short(blocksOf('| Invoice | Total |\n|:--|--:|\n| INV-1 | **480.00** |\n| a \\| b |\n| 1 | 2 | 3 |\nAfter'))).toEqual([{ table: [['Invoice', 'Total'], ['INV-1', '<b>480.00</b>'], ['a | b', ''], ['1', '2 | 3']] }, 'After'])
    expect(short(blocksOf('a | b\nc | d'))).toEqual(['a | b\nc | d'])
  })

  test('code stays as it is, also as long as it is written', () => {
    expect(short(blocksOf('So:\n```sql\nselect * from **a**\n\n- no list\n```\nDone'))).toEqual(['So:', { code: 'select * from **a**\n\n- no list' }, 'Done'])
    expect(short(blocksOf('```\nnot over'))).toEqual([{ code: 'not over' }])
    expect(short(blocksOf('~~~~\n```\n~~~~'))).toEqual([{ code: '```' }])
  })

  test('a quote', () => expect(short(blocksOf('> Dear Ms Miller,\n> we are sorry.\nYours'))).toEqual([{ quote: ['Dear Ms Miller,\nwe are sorry.'] }, 'Yours']))
})

test('nothing of a text is lost while it comes in, piece by piece', () => {
  const text = '# Head\n\nThe **rule** [source 1]:\n\n1. *one*\n2. `two`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\ncode\n```\nEnd'
  const letters = (one: string): string => wordsOf(one).replace(/[^\p{L}\p{N}]/gu, '')
  for (let end = 1; end <= text.length; end++) {
    const now = text.slice(0, end)
    // a number that makes the item or a source, and the name behind a fence, are no words
    const all = now.replace(/\[source \d+\]/g, '').replace(/^\d+\. /gm, '$& ').replace(/[^\p{L}\p{N}]/gu, '')
    expect([end, letters(now)]).toEqual([end, all])
  }
})

test('what is read out and taken along has words and no signs', () => {
  expect(wordsOf('## Refund\n\nIt is **done** [source 1].\n\n- one\n- two\n\n| a | b |\n|--|--|\n| 1 | 2 |')).toBe('Refund\n\nIt is done .\n\n- one\n- two\n\na\tb\n1\t2')
  expect(wordsOf('Paid [source 2].', (number) => ` [${number}]`)).toBe('Paid  [2].')
})

test('read out, there is no mark, no sign and no space before a point', () => {
  expect(readOut('It is **paid** [source 1], and [source 12] over [source 3].')).toBe('It is paid, and over.')
  expect(readOut('')).toBe('')
})

describe('whether words stand in an answer', () => {
  test.each<[string, string, boolean]>([
    ['It can go back within **30 days** [source 1].', '30 days', true],
    ['It can go back within **30 days** [source 1].', 'within 30 days.', true],
    ['It can go back within 30\n  days.', '30 DAYS', true],
    ['The amount is\u00a0480.00', 'amount is 480.00', true],
    ['The amount is 480.00 [source 1] EUR', '480.00 EUR', true],
    ['It can go back.', '30 days', false],
    ['It can go back [source 30].', '30', false],
    // somebody may write the marks into a test
    ['It is **paid**.', '**paid**', true],
    ['| a | b |\n|--|--|\n| 480.00 | EUR |', '480.00', true],
    ['Anything', '', true],
  ])('%j holds %j: %p', (text, words, expected) => expect(holdsWords(text, words)).toBe(expected))
})

test('no text takes long, whatever stands in it', () => {
  for (const bad of ['**a ', '*a ', '_a ', '`a ', '[a](', '![', '- ', '  - ', '| a ', '|-', '> ', '```\n', '~~a ', '\\', '[source ', '1. ', '***', '# ', '****a']) {
    const begun = performance.now()
    blocksOf(bad.repeat(Math.ceil(50_000 / bad.length)))
    blocksOf(`${bad}\n`.repeat(Math.ceil(50_000 / bad.length)))
    expect([bad, performance.now() - begun < 1500]).toEqual([bad, true])
  }
})
