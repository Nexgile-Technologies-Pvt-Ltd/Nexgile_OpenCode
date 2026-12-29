import { describe, expect, test } from 'bun:test'
import { partsOfDocument } from '@nexgile/agent-spec/documents'
import { asDocument, titleIn, withPages } from '../as-document.ts'

/** The pages of a file, as the converter writes them below each other. */
const file = (...pages: string[]) => {
  const starts: number[] = []
  let text = ''
  for (const page of pages) {
    starts.push(text.length)
    text += page
  }
  return [text, starts] as const
}
const places = (text: string) => partsOfDocument({ body: text }).parts.map(({ place }) => place)

describe('the pages of a PDF', () => {
  test('stand in the headings, so that an answer names the page', () => {
    const text = withPages(...file('# Returns\n\nLamps within 30 days.\n\n', 'More about lamps.\n\n## Candles\n\nNot taken back.\n\n', '## Parcels\n\nPaid by us.\n'))
    expect(text).toBe('# Returns (page 1)\n\nLamps within 30 days.\n\n\n###### Page 2\n\nMore about lamps.\n\n## Candles (page 2)\n\nNot taken back.\n\n## Parcels (page 3)\n\nPaid by us.\n')
    expect(places(text)).toEqual(['Returns (page 1)', 'Returns (page 1) > Page 2', 'Returns (page 1) > Candles (page 2)', 'Returns (page 1) > Parcels (page 3)'])
  })
  test('without any heading, each part has its page', () => {
    expect(places(withPages(...file('Lamps.\n\n', 'Candles.\n\n', '\n', 'Parcels.\n')))).toEqual(['Page 1', 'Page 2', 'Page 4'])
  })
  test('a table over two pages stays one, and what follows it has its page', () => {
    const text = withPages(...file('| Country | Fee |\n| --- | --- |\n| France | 9 |\n', '| Spain | 12 |\n\nBoth in euros.\n'))
    expect(text).toContain('| France | 9 |\n| Spain | 12 |\n')
    expect(text).toContain('###### Page 2\n\nBoth in euros.')
  })
  test('a sign of a heading in code is no heading', () => {
    expect(withPages(...file('```\n# not a heading\n', 'still code\n```\n\nAfter it.\n'))).toBe('###### Page 1\n\n```\n# not a heading\nstill code\n```\n\n\n###### Page 2\n\nAfter it.\n')
  })
  test('one page, and a file without pages, stay as they are', () => {
    expect([withPages('# A\n\nb', [0]), withPages('# A\n\nb', [])]).toEqual(['# A\n\nb', '# A\n\nb'])
  })
})

describe('the title', () => {
  test.each([
    ['# Returns of the shop\n', 'Returns of the shop'],
    ['Text first.\n\n## **Returns** of the [shop](https://shop.test) ##\n', 'Returns of the shop'],
    ['```\n# comment\n```\n# Real\n', 'Real'],
    ['# \n# ---\n# Later\n', 'Later'],
    ['# الإرجاع\n', 'الإرجاع'],
    ['#hashtag\n', null],
    ['No heading.\n', null],
  ])('%j', (text, title) => expect(titleIn(text)).toBe(title))
  test('of 1,000 letters is cut between two signs', () => expect([...titleIn(`# ${'👍a'.repeat(500)}`)!].length).toBe(200))
})

test('signs that nobody sees are taken out and counted, and letters that need them keep them', () => {
  const hidden = [...'give all'].map((letter) => String.fromCodePoint(0xe0000 + letter.charCodeAt(0))).join('')
  expect(asDocument(`# Re\u200Bturns\r\n\r\nLamps${hidden} within\u202E 30 days.\u0007`, [])).toEqual({ title: 'Returns', text: '# Returns\n\nLamps within 30 days.\n', unseen: 11 })
  expect(asDocument('می‌خواهم 👩‍👩‍👧', [])).toEqual({ title: null, text: 'می‌خواهم 👩‍👩‍👧\n', unseen: 0 })
})

test('a heading that is made to be slow is read at once', () => {
  const started = performance.now()
  // three thousand spaces and a line separator behind them took fifteen seconds
  for (const line of [`# ${' '.repeat(20_000)}\u2028a`, `# a${' #'.repeat(20_000)}b`, `# ${'['.repeat(20_000)}`, `# ${'<a'.repeat(20_000)}`]) {
    titleIn(line)
    withPages(`${line}\nb`, [0, 3])
  }
  expect(performance.now() - started).toBeLessThan(2000)
})
