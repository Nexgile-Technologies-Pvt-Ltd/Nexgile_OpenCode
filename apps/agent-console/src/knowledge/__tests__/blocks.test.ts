import { describe, expect, test } from 'bun:test'
import { shownIn } from '../blocks.ts'

const table = (head: string[] | null, ...rows: string[][]) => ({ kind: 'table', head, rows }) as const
const text = (words: string) => ({ kind: 'text', text: words }) as const

describe('the text of a document', () => {
  test('has its tables as tables, in Markdown and as the reader of Word files and web pages writes them', () => {
    expect(shownIn('Before.\n| Goods | Days |\n|---|:-:|\n| Food | 14 |\n| a \\| b |  |\n\nAfter.')).toEqual([text('Before.'), table(['Goods', 'Days'], ['Food', '14'], ['a | b', '']), text('After.')])
    expect(shownIn('|Goods|Days|\n|-|-|\n|Food|14|')).toEqual([table(['Goods', 'Days'], ['Food', '14'])])
    // the next part of a long table begins with its first line, and without the one below it
    expect(shownIn('| Goods | Days |\n| Tools | 30 |')).toEqual([table(['Goods', 'Days'], ['Tools', '30'])])
    expect(shownIn('Country | Limit | Who\nAustria | 500 EUR per case | - clerk - lead\nGermany | | lead of the team\n| 700 |')).toEqual([table(['Country', 'Limit', 'Who'], ['Austria', '500 EUR per case', '- clerk - lead'], ['Germany', '', 'lead of the team'], ['', '700', ''])])
    expect(shownIn('| EUR | CHF\nA | 1 | 2')).toEqual([table(['', 'EUR', 'CHF'], ['A', '1', '2'])])
  })

  test('has the values of a chart as a table without a head', () => {
    const chart = '[chart, read from a picture: its values are not exact] Pieces by week'
    expect(shownIn(`${chart}\nW1 | about 40 [read from a picture]\nW2 | not readable [read from a picture]\nEnd`)).toEqual([
      text(chart), table(null, ['W1', 'about 40 [read from a picture]'], ['W2', 'not readable [read from a picture]']), text('End'),
    ])
  })

  test('stays as it is where no table is', () => {
    for (const words of ['An order | that is late.', 'a||b\nc||d', '- one\n- two\n\nThree', '|', '---|---', '| a |\n| b |', '']) expect(shownIn(words)).toEqual(words === '' ? [] : [text(words)])
    expect(shownIn('\n\nOne\n\nTwo\n')).toEqual([text('One\n\nTwo')])
    // two tables with a text between them, and what looks like markup is only words
    expect(shownIn('a | b\nc | d\n<b>x</b>\ne | f\ng | h').map(({ kind }) => kind)).toEqual(['table', 'text', 'table'])
    expect(shownIn(Array.from({ length: 3 }, () => Array.from({ length: 60 }, () => 'x').join(' | ')).join('\n'))[0]!.kind).toBe('text')
  })

  test('of a file that is a table itself has one row for each line, whatever stands between its cells', () => {
    expect(shownIn('Country;Limit\nAT;500\nDE;"5;0"', true)).toEqual([table(['Country', 'Limit'], ['AT', '500'], ['DE', '5;0'])])
    expect(shownIn('a,b\n"two\nlines","say ""yes"""\n,2', true)).toEqual([table(['a', 'b'], ['two\nlines', 'say "yes"'], ['', '2'])])
    expect(shownIn('a\tb\n1\t2\n', true)).toEqual([table(['a', 'b'], ['1', '2'])])
    for (const words of ['one line', 'a,b', 'one\ntwo']) expect(shownIn(words, true)).toEqual([text(words)])
  })

  test('takes no time, however it is made', () => {
    const begun = performance.now()
    for (const words of ['| '.repeat(20_000), '|-'.repeat(20_000), `${'\\|'.repeat(20_000)}\n|`, '"'.repeat(40_000), Array.from({ length: 5_000 }, () => 'a | b').join('\n')]) for (const isRows of [false, true]) shownIn(words, isRows)
    expect(performance.now() - begun).toBeLessThan(1_000)
  })
})
