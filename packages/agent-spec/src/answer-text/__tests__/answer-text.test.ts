import { describe, expect, test } from 'bun:test'
import { type Block, blocksOf, headsOf, holdsWords, type Inline, inlineOf, readOut, wordsOf } from '../index.ts'

/** A short way to write what comes out: `<b>`, `<i>`, `<s>`, `<code>` and `[1]`. */
const shortInline = (parts: readonly Inline[]): string => parts.map((part) => {
  if (part.kind === 'text') return part.text
  if (part.kind === 'code') return `<code>${part.text}</code>`
  if (part.kind === 'source') return `[${part.number}]`
  const tag = { strong: 'b', emphasis: 'i', struck: 's' }[part.kind]
  return `<${tag}>${shortInline(part.inside)}</${tag}>`
}).join('')
const short = (blocks: readonly Block[]): unknown[] => blocks.map((block) => {
  if (block.kind === 'line') return '---'
  if (block.kind === 'code') return { code: block.text }
  if (block.kind === 'list') return block.items.map(({ number, blocks: inside }) => [number ?? '-', ...short(inside)])
  if (block.kind === 'table') return { table: [block.head, ...block.rows].map((row) => row.map(shortInline)) }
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
    ['snake_case_name and __init__.py', 'snake_case_name and <b>init</b>.py'],
    ['**not closed and *neither', '**not closed and *neither'],
    ['\\*so\\* it is', '*so* it is'],
    ['5 ** 2 ** 1', '5 ** 2 ** 1'],
    ['[1] and [source x]', '[1] and [source x]'],
    ['über_alles_ und _so_', 'über_alles_ und <i>so</i>'],
  ] as const) test(JSON.stringify(written), () => expect(shortInline(inlineOf(written))).toBe(expected))

  test('a link shows where it leads and is none, a picture is its words, and HTML is letters', () => {
    expect(short(blocksOf('Open [your bank](https://evil.test/login "Bank") now.'))).toEqual(['Open your bank (https://evil.test/login) now.'])
    expect(short(blocksOf('![a cat](https://evil.test/pixel.gif?who=mia)'))).toEqual(['a cat (https://evil.test/pixel.gif?who=mia)'])
    expect(short(blocksOf('[https://acme.test](https://acme.test) ![](https://x.test/a.png)'))).toEqual(['https://acme.test https://x.test/a.png'])
    expect(short(blocksOf('[run](javascript:alert(1)) <script>alert(1)</script> <img src=x onerror=alert(1)>'))).toEqual(['run (javascript:alert(1)) <script>alert(1)</script> <img src=x onerror=alert(1)>'])
    // every part that comes out is text: there is no kind for a link, a picture or HTML
    const kinds = new Set(blocksOf('[a](b) ![c](d) <b>e</b>').flatMap((one) => ('inside' in one ? one.inside.map(({ kind }) => kind) : [one.kind])))
    expect([...kinds]).toEqual(['text'])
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

  test('a quote', () => expect(short(blocksOf('> Dear Ms Miller,\n> we are sorry.\nYours'))).toEqual([{ quote: 'Dear Ms Miller,\nwe are sorry.' }, 'Yours']))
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
