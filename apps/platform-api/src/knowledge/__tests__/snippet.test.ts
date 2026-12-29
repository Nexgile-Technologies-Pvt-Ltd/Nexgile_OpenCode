/** SRC-14 (#917): what a hit shows of a passage, above all of a table: the rows that were asked for, under their headings. */
import { describe, expect, test } from 'bun:test'
import { cutSnippet, snippetOf } from '../snippet.ts'

const HEAD = '| ID | Country | Order limit |\n| --- | --- | --- |'
const rows = (from: number, to: number, more: (id: number) => string = () => '') => Array.from({ length: to - from + 1 }, (_, i) => `| ${from + i} | Landia ${from + i}${more(from + i)} | ${100 + from + i} |`).join('\n')
const TABLE = `${HEAD}\n${rows(201, 300)}`

describe('a passage that is a table', () => {
  test('the row that was asked for stands under its headings, wherever it is in the passage', () => {
    for (const id of [231, 260, 299]) expect(snippetOf(TABLE, 600, `landia ${id}`)).toBe(`${HEAD}\n…\n| ${id} | Landia ${id} | ${100 + id} |\n…`)
    expect(snippetOf(TABLE, 600, 'Landia 300')).toBe(`${HEAD}\n…\n| 300 | Landia 300 | 400 |`)
    // a number that is part of another one is not that one
    expect(snippetOf(`${HEAD}\n${rows(1201, 1290)}\n| 7 | Zed | 201 |`, 600, '201')).toContain('| 7 | Zed | 201 |')
  })

  test('several rows that hold as many words are there as far as there is room, with a mark where rows are missing', () => {
    const text = `${HEAD}\n${rows(1, 100, (id) => (id > 30 && id % 40 < 2 ? ' north' : ''))}`
    expect(snippetOf(text, 600, 'north limits').split('\n').slice(2)).toEqual(['…', '| 40 | Landia 40 north | 140 |', '| 41 | Landia 41 north | 141 |', '…', '| 80 | Landia 80 north | 180 |', '| 81 | Landia 81 north | 181 |', '…'])
    const many = snippetOf(`${HEAD}\n${rows(1, 100, (id) => (id > 50 ? ' south' : ''))}`, 300, 'south')
    expect(many).toStartWith(`${HEAD}\n…\n| 51 | Landia 51 south | 151 |\n| 52 |`)
    expect(many).toEndWith('|\n…')
    expect(many.length).toBeLessThanOrEqual(300)
  })

  test('as before: what is shown anyway holds the words, no row does, or the passage is short', () => {
    for (const question of ['Landia 203', 'nothing of this', '']) expect(snippetOf(TABLE, 600, question)).toBe(cutSnippet(TABLE, 600))
    const intro = `The narwhal limits.\n\n${TABLE}`
    expect(snippetOf(intro, 600, 'narwhal')).toBe(cutSnippet(intro, 600))
    expect(snippetOf(HEAD, 600, 'country')).toBe(HEAD)
  })

  test('the words of a row that count also with another ending, and in a language without spaces', () => {
    const text = `${HEAD}\n${rows(1, 60)}\n| 61 | Österreich | 5 |\n| 62 | 日本 | 6 |`
    expect(snippetOf(text, 300, 'Österreichs')).toContain('| 61 | Österreich | 5 |')
    expect(snippetOf(text, 300, '日本')).toContain('| 62 | 日本 | 6 |')
  })

  test('a heading row that takes all the room: each value after its own heading, and empty cells are left out', () => {
    const headings = Array.from({ length: 40 }, (_, i) => `Heading number ${i + 1}`)
    const wide = `| ${headings.join(' | ')} |\n|${' --- |'.repeat(40)}\n${Array.from({ length: 9 }, (_, i) => `| Row ${i + 1} | a \\| b |${' |'.repeat(37)} last ${i + 1} |`).join('\n')}`
    expect(snippetOf(wide, 600, 'row 7')).toBe('Heading number 1: Row 7; Heading number 2: a \\| b; Heading number 40: last 7')
  })

  test('a number of five digits or more is that number, not one that begins like it', () => {
    const norms = `| Norm | Text |\n| --- | --- |\n${Array.from({ length: 40 }, (_, i) => `| DIN ${18300 + i} | What is said about work number ${i} |`).join('\n')}`
    expect(snippetOf(norms, 300, '18335')).toBe('| Norm | Text |\n| --- | --- |\n…\n| DIN 18335 | What is said about work number 35 |\n…')
    const text = Array.from({ length: 60 }, (_, i) => `Order AB${10_000 + i} is paid.`).join(' ')
    expect(snippetOf(text, 100, 'AB10047')).toContain('Order AB10047 is paid.')
  })

  test('a row that is longer than a hit may be shows the place with the words', () => {
    const long = `| No. | Text |\n| --- | --- |\n| 1 | ${Array.from({ length: 80 }, (_, i) => `Sentence ${i} says something.`).join(' ')} It ends with a penguin. |\n| 2 | Short |`
    const shown = snippetOf(long, 300, 'penguin')
    expect(shown).toContain('It ends with a penguin.')
    expect(shown.length).toBeLessThanOrEqual(300)
  })

  test('never longer than it may be', () => {
    for (const max of [1, 2, 10, 60, 80, 100, 200, 600]) for (const question of ['Landia 290', 'landia', '150']) expect(snippetOf(TABLE, max, question).length).toBeLessThanOrEqual(max)
  })
})

test('any other text is cut at a space, with an ellipsis', () => {
  expect(cutSnippet('  one two three  ', 20)).toBe('one two three')
  expect(cutSnippet('one two three', 9)).toBe('one two…')
  expect(cutSnippet('onetwothree', 5)).toBe('onet…')
  expect(cutSnippet('abc', 1)).toBe('a')
})

describe('a passage of prose (#1223)', () => {
  const chapter = (n: number) => `${n}.1 The clerk checks the slip. ${n}.2 The supervisor signs the list.`
  const LONG = `${Array.from({ length: 20 }, (_, i) => chapter(i + 1)).join('\n')}\n21.1 A refund above 12,345 EUR on a Sunday needs two signatures. 21.2 Nobody signs alone.`

  test('the place that holds the words is shown, wherever it is in the passage, from the start of a sentence', () => {
    const shown = snippetOf(LONG, 200, '12,345')
    expect(shown).toContain('21.1 A refund above 12,345 EUR on a Sunday needs two signatures.')
    expect(shown).toMatch(/^…\d+\.\d /)
    expect(shown).not.toEndWith('…')
    const middle = snippetOf(`${LONG}\n${LONG.replace('12,345', '99')}`, 200, 'sunday 12,345')
    expect(middle).toContain('12,345 EUR on a Sunday')
    expect(middle).toStartWith('…')
    expect(middle).toEndWith('…')
  })

  test('the place with the most of the words wins over an earlier one with fewer', () => {
    expect(snippetOf(LONG, 200, 'supervisor refund sunday')).toContain('A refund above 12,345 EUR on a Sunday')
  })

  test('the start of the passage, when it holds as many of the words, or none of them stands anywhere', () => {
    for (const question of ['clerk', 'the supervisor signs', 'nothing-of-this', '']) expect(snippetOf(LONG, 200, question)).toBe(cutSnippet(LONG, 200))
  })

  test('another ending of a word, a script without spaces, and a text with no spaces at all', () => {
    expect(snippetOf(LONG, 200, 'signature refunds')).toContain('needs two signatures')
    expect(snippetOf(`${'伝票を確認します。'.repeat(60)}返金には理由が必要です。${'伝票を確認します。'.repeat(60)}`, 100, '返金')).toContain('返金には理由が必要です。')
    expect(snippetOf(`${'x'.repeat(900)}-needle`, 50, 'needle')).toBe('…needle')
  })

  test('never longer than it may be, and never without the words when there is room for them', () => {
    for (const max of [1, 2, 3, 10, 40, 60, 100, 200, 600]) {
      const shown = snippetOf(LONG, max, 'sunday')
      expect(shown.length).toBeLessThanOrEqual(max)
      if (max >= 40) expect(shown).toContain('Sunday')
    }
  })
})
