import { describe, expect, test } from 'bun:test'
import { rangesIn, withMovedLines } from '../lines.ts'
import { pageMarkdown } from '../markdown.ts'
import { founded, linesIn, pageOf, plainOf, readSection, saidIn, sectionsIn, spansOf, withoutEmptyColumns, withoutSaid, writtenSection } from '../text.ts'

const words = (text: string, language?: string) => saidIn(founded(readSection(text, language)).blocks).map((said) => said.words)

describe('lines in a text', () => {
  test('every way in which people and models write them', () => {
    expect(rangesIn('src/pay.ts:18-44')).toEqual([{ path: 'src/pay.ts', from: 18, to: 44 }])
    expect(rangesIn('src/pay.ts:18–44, src/order.ts:9')).toEqual([{ path: 'src/pay.ts', from: 18, to: 44 }, { path: 'src/order.ts', from: 9, to: 9 }])
    expect(rangesIn('src/pay.ts#L18-L44')).toEqual([{ path: 'src/pay.ts', from: 18, to: 44 }])
    expect(rangesIn('`./src/pay.ts:44-18`')).toEqual([{ path: 'src/pay.ts', from: 18, to: 44 }])
    expect(rangesIn('src/pay.ts:3-5, 9-12')).toEqual([{ path: 'src/pay.ts', from: 3, to: 5 }, { path: 'src/pay.ts', from: 9, to: 12 }])
    expect(rangesIn('src/a, b.ts:3')).toEqual([{ path: 'src/a, b.ts', from: 3, to: 3 }])
    expect(rangesIn('src/pay.ts:0')).toEqual([])
    expect(rangesIn('src/pay.ts')).toEqual([])
  })

  test('a path with brackets, spaces and letters of another script', () => {
    const { ranges } = readSection('It opens a product [[app/[id]/page.tsx:3-9]]. All of them [[app/[[...slug]]/page.tsx:1]]. 注文 [[src/注文 処理.ts:2-4]].')
    expect(ranges.map((range) => range.path)).toEqual(['app/[id]/page.tsx', 'app/[[...slug]]/page.tsx', 'src/注文 処理.ts'])
  })

  test('new places are put into the text, and nothing else of it changes', () => {
    const text = 'A `pays` [[a.ts:1-3, b.ts:7]]. B [[c.ts:4]]'
    expect(withMovedLines(text, (range) => (range.path === 'a.ts' ? { path: 'x/a.ts', from: 5, to: 7 } : null))).toBe('A `pays` [[x/a.ts:5-7, b.ts:7]]. B [[c.ts:4]]')
    expect(withMovedLines(text, () => null)).toBe(text)
  })
})

describe('the sections of a page', () => {
  test('a title, a text before the first heading, and headings in code are none', () => {
    const read = sectionsIn('# An order is paid\n\nFirst.\n\n## One\n\n```sh\n## no heading\n```\n\n## `Two` [[a.ts:1]] ##\ntext\n')
    expect(read.title).toBe('An order is paid')
    expect(read.sections).toEqual([{ heading: '', text: 'First.' }, { heading: 'One', text: '```sh\n## no heading\n```' }, { heading: 'Two', text: 'text' }])
    expect(sectionsIn(pageOf(read.sections)).sections).toEqual(read.sections)
  })
})

describe('sentences and their lines', () => {
  test('lines before and behind the full stop belong to the sentence that they stand at', () => {
    const { blocks, ranges } = readSection('The basket becomes an order [[order.ts:12-30]]. It is open. [[order.ts:31]] Then `pay` asks the provider [[pay.ts:18-44]].')
    expect(blocks).toEqual([
      {
        type: 'text',
        claims: [
          { spans: [{ text: 'The basket becomes an order.' }], lines: [0] },
          { spans: [{ text: 'It is open.' }], lines: [1] },
          { spans: [{ text: 'Then ' }, { text: 'pay', style: 'code' }, { text: ' asks the provider.' }], lines: [2] },
        ],
      },
    ])
    expect(ranges).toHaveLength(3)
  })

  test('a sentence without lines takes those of the next one; one that nothing follows is left out', () => {
    expect(words('One. Two [[a.ts:1]]. Three.')).toEqual(['One.', 'Two.'])
    expect(words('Nothing shows this at all.')).toEqual([])
    expect(words('1a. 2a. 3a. 4a. 5a [[a.ts:1]].'.replaceAll('a.', ' it is so.').replace('5a', 'The end'))).not.toContain('1 it is so.')
  })

  test('one whose own lines show nothing is left out, and does not take those of the next', () => {
    const section = readSection('Wrong [[gone.ts:1]]. Right [[a.ts:1]].')
    const kept = founded(section, (range) => range.path === 'a.ts')
    expect(saidIn(kept.blocks)).toEqual([{ words: 'Right.', lines: [0] }])
    expect(kept.ranges).toEqual([{ path: 'a.ts', from: 1, to: 1 }])
  })

  test('Japanese ends its sentences without a space', () => {
    expect(words('注文は開いています[[a.ts:1]]。支払いは一度だけです[[b.ts:2-3]]。', 'ja')).toEqual(['注文は開いています。', '支払いは一度だけです。'])
  })

  test('a name with dots ends no sentence', () => {
    expect(words('It reads `config.local.json` and e.g. the port [[a.ts:1]].')).toEqual(['It reads config.local.json and e.g. the port.'])
  })

  test('code marks around the lines, or around a sentence with its lines, are none of the text', () => {
    const read = readSection('`find` trims the words. `[[a.ts:1]]` It asks nobody. `[[a.ts:2]]`\n\n`The order is open. [[a.ts:3]]`\n\n- `find` trims `[[a.ts:4]]`')
    expect(saidIn(read.blocks)).toEqual([
      { words: 'find trims the words.', lines: [0] },
      { words: 'It asks nobody.', lines: [1] },
      { words: 'The order is open.', lines: [2] },
      { words: 'find trims', lines: [3] },
    ])
    expect(writtenSection(read)).not.toContain('``')
  })

  test('code and addresses with full stops, question marks and spaces stay in one piece', () => {
    expect(words('It calls `open(). Then()` first [[a.ts:1]]. It is `a ? B : C` [[a.ts:2]].')).toEqual(['It calls open(). Then() first.', 'It is a ? B : C.'])
    expect(words('It asks https://api.shop.test/v1?Page=1 and imports from ../Accounts!Main [[a.ts:1]].')).toEqual([
      'It asks https://api.shop.test/v1?Page=1 and imports from ../Accounts!Main.',
    ])
    expect(words('`pageOf` shows the last page. `found` needs three letters, e.g. `tea`. `priceToday` takes the offer [[a.ts:1]].')).toEqual(['pageOf shows the last page.', 'found needs three letters, e.g. tea.', 'priceToday takes the offer.'])
    expect(words('Siehe z. B. `Kasse` bzw. `Laden` [[a.ts:1]].', 'de')).toEqual(['Siehe z. B. Kasse bzw. Laden.'])
    expect(words('A ` alone holds nothing open [[a.ts:1]]. The next one stands for itself [[a.ts:2]].')).toHaveLength(2)
  })
})

describe('lists, tables, code and pictures', () => {
  test('a column that held nothing but lines goes, and one with a word in it stays', () => {
    const { blocks } = withoutEmptyColumns(readSection('| Folder | What it is | Shown by |\n| --- | --- | --- |\n| `shop` | A shop | [[a.ts:1]] |\n| `till` | | [[a.ts:2]] |'))
    expect(blocks).toMatchObject([{ type: 'table', head: [[{ text: 'Folder' }], [{ text: 'What it is' }]], rows: [{ lines: [0] }, { lines: [1] }] }])
    expect((blocks[0] as { rows: Array<{ cells: unknown[] }> }).rows.map((row) => row.cells.length)).toEqual([2, 2])
    const all = readSection('| [[a.ts:1]] |\n| [[a.ts:2]] |')
    expect(withoutEmptyColumns(all)).toEqual(all)
  })

  const page = [
    'Two ways [[a.ts:1]]:',
    '',
    '- **A new way to pay** [[providers/index.ts:9]]',
    '- A new mail',
    '  with a second line [[mail/templates:1-3]]',
    '',
    '1. Install [[package.json:2]]',
    '2. Start',
    '',
    '| Task | Where |',
    '| --- | --- |',
    '| A new price | `price.ts` [[price.ts:3]] |',
    '| A \\| B | nowhere |',
    '',
    '```sh',
    'bun install',
    '```',
    '[[package.json:5-9]]',
    '',
    '```picture',
    'Basket -> Order: opens it [[order.ts:12-30]]',
    'Order --> Payment -> Mail: sends [[mail.ts:1]]',
    'Order [[order.ts:1]]',
    'Alone',
    'Payment -> Nothing',
    '```',
  ].join('\n')

  test('what has no lines goes', () => {
    const kept = founded(readSection(page))
    expect(kept.blocks.map((block) => block.type)).toEqual(['text', 'list', 'list', 'table', 'code', 'picture'])
    expect(kept.blocks[1]).toMatchObject({ isOrdered: false, items: [{ spans: [{ text: 'A new way to pay', style: 'strong' }] }, { spans: [{ text: 'A new mail with a second line' }] }] })
    expect(kept.blocks[2]).toMatchObject({ isOrdered: true, items: [{ spans: [{ text: 'Install' }] }] })
    expect(kept.blocks[3]).toMatchObject({ rows: [{ cells: [[{ text: 'A new price' }], [{ text: 'price.ts', style: 'code' }]] }] })
    expect(kept.blocks[4]).toMatchObject({ language: 'sh', text: 'bun install' })
    const picture = kept.blocks[5]
    if (picture?.type !== 'picture') throw new Error('no picture')
    expect(picture.boxes.map((box) => box.name)).toEqual(['Basket', 'Order', 'Payment', 'Mail'])
    expect(picture.arrows.map(({ from, to, label }) => [from, to, label])).toEqual([[0, 1, 'opens it'], [1, 2, ''], [2, 3, 'sends']])
  })

  test('written and read again it says the same', () => {
    const once = founded(readSection(page))
    const again = readSection(writtenSection(once))
    expect(saidIn(again.blocks).map((said) => said.words).sort()).toEqual(saidIn(once.blocks).map((said) => said.words).sort())
    expect(writtenSection(founded(readSection(writtenSection(again))))).toBe(writtenSection(again))
    expect(linesIn(again.blocks).flat().every((n) => again.ranges[n] !== undefined)).toBe(true)
  })

  test('the ones that a check says no to go, and their lines with them', () => {
    const section = founded(readSection('One [[a.ts:1]]. Two [[b.ts:1]].\n\n- three [[c.ts:1]]'))
    const kept = withoutSaid(section, (place) => place !== 1)
    expect(saidIn(kept.blocks).map((said) => said.words)).toEqual(['One.', 'three'])
    expect(kept.ranges.map((range) => range.path)).toEqual(['a.ts', 'c.ts'])
  })
})

describe('words of a stranger', () => {
  test('links, images and HTML are only words', () => {
    expect(plainOf('See [the page](https://evil.example/?q=(a)) and ![x](http://evil.example/p.png) <b onclick="x">now</b>')).toBe('See the page and x <b onclick="x">now</b>')
    expect(spansOf('a_b_c and 2*3*4 and *so*')).toEqual([{ text: 'a_b_c and 2*3*4 and ' }, { text: 'so', style: 'em' }])
  })

  test('letters that nobody sees do not come in', () => {
    expect(readSection('A\u0000\uE000B [[a.ts:1]].').blocks).toEqual([{ type: 'text', claims: [{ spans: [{ text: 'AB.' }], lines: [0] }] }])
  })

  test('a long and strange text takes no time', () => {
    const started = performance.now()
    readSection('[['.repeat(30_000))
    readSection(`${'*a'.repeat(20_000)} [[a.ts:1]]`)
    readSection('`'.repeat(50_000))
    readSection('[a]('.repeat(15_000))
    readSection(`[[${'a, '.repeat(18_000)}a.ts:1]]`)
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})

test('in a file, sentences in a row that the same lines show name them once', () => {
  const read = readSection('One. Two [[a.ts:1]]. Three [[a.ts:2]].')
  const lines = read.ranges.map((range) => ({ ...range, url: null }))
  const file = pageMarkdown({ title: 'Start', sections: [{ heading: '', blocks: read.blocks, lines }] } as unknown as Parameters<typeof pageMarkdown>[0])
  expect(file.match(/a\.ts:1/g)).toHaveLength(1)
  expect(file).toMatch(/One\. Two\.? .*a\.ts:1.* Three\.? .*a\.ts:2/)
})
