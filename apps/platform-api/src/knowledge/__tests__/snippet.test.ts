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

  test('never longer than it may be', () => {
    for (const max of [1, 2, 10, 60, 80, 100, 200, 600]) for (const question of ['Landia 290', 'landia', '150']) expect(snippetOf(TABLE, max, question).length).toBeLessThanOrEqual(max)
  })
})

test('any other text is cut at a space, with an ellipsis', () => {
  expect(cutSnippet('  one two three  ', 20)).toBe('one two three')
  expect(cutSnippet('one two three', 9)).toBe('one two…')
  expect(cutSnippet('onetwothree', 5)).toBe('onet…')
  expect(cutSnippet('abc', 1)).toBe('a')
  expect(snippetOf(`${'word '.repeat(200)}needle`, 50, 'needle')).toBe(cutSnippet('word '.repeat(200), 50))
})
