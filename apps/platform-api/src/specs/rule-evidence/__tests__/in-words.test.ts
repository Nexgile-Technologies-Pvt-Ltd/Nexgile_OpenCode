/**
 * CIX-8: a line in words as the quote of evidence (in-words.ts, `checkQuote` in check.ts): it counts when it comes from the
 * lines that are named, whoever wrote it down: with the place the tool puts before it, with a `|` or a `\|`, over more
 * than one line. Pure; with a Git host in code-check.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { codeLinesOf } from '@nexgile/spec-model/code-evidence'
import { DAMAGED, DISCOUNT_TABLE, HOSTILE, ORDER_APPROVAL } from '../../../../../../packages/shared/src/codebase-index/__tests__/made-up-rules.ts'
import { checkQuote } from '../check.ts'
import { overlaps, placesInWords, rulesInWords } from '../in-words.ts'

const table = rulesInWords('discount.dmn', DISCOUNT_TABLE)!
const process = rulesInWords('approval.bpmn', ORDER_APPROVAL)!
const lineOf = (rules: typeof table, words: string) => rules.lines.find((l) => l.text.includes(words))!
const row = (n: number) => lineOf(table, `| ${n} |`)
const file = (path: string, text: string) => ({ lines: codeLinesOf(text), inWords: () => rulesInWords(path, text) })

describe('rulesInWords', () => {
  test('null for a file that holds no rules, one that is damaged and one with a document type', () => {
    expect(table.language).toBe('DMN')
    for (const [path, text] of [['a.ts', 'const limit = 500'], ['pom.xml', '<project/>'], ['a.bpmn', DAMAGED], ['b.bpmn', HOSTILE], ['c.dmn', '']] as const) expect(rulesInWords(path, text)).toBeNull()
  })
})

describe('placesInWords', () => {
  test('the lines of the file that a row, a condition or two lines together are from', () => {
    expect(placesInWords(table, row(3).text)).toEqual([{ from: row(3).from, to: row(3).to }])
    expect(placesInWords(table, `${row(3).text}\n${row(4).text}`)).toEqual([{ from: row(3).from, to: row(4).to }])
    const large = lineOf(process, 'amount > 25000')
    expect(placesInWords(process, large.text)).toEqual([{ from: large.from, to: large.to }])
    expect(placesInWords(process, 'If amount > 25000')).toEqual([{ from: large.from, to: large.to }])
  })
  test('with the place that the tool writes before a line, other spaces, and the sign between two cells as it is', () => {
    const { from, to, text } = row(5)
    for (const quote of [`${from}-${to} rule: ${text}`, `  ${from}-${to}: ${text}`, `${from}: ${text}`, text.replaceAll(' | ', '  |  ')]) expect([quote, placesInWords(table, quote)]).toEqual([quote, [{ from, to }]])
    const piped = rulesInWords('p.dmn', DISCOUNT_TABLE.replace('"platinum"', '"a" | "b"'))!
    const said = piped.lines.find((l) => l.text.includes('"a"'))!
    expect(said.text).toContain('\\|')
    for (const quote of [said.text, said.text.replaceAll('\\|', '|')]) expect(placesInWords(piped, quote)).toEqual([{ from: said.from, to: said.to }])
  })
  test('nothing for words the file does not say, and for the row of another table', () => {
    for (const quote of ['| 3 | [100..500[ | "gold" | 99 |', 'If amount > 1', '']) expect(placesInWords(table, quote)).toEqual([])
  })
})

describe('checkQuote', () => {
  const dmn = file('discount.dmn', DISCOUNT_TABLE)
  test('a row with its own lines, or some of them, is right; with the lines of another row it is told where it is', () => {
    const { from, to, text } = row(7)
    expect(checkQuote(dmn, { from, to }, text)).toMatchObject({ ok: true })
    expect(checkQuote(dmn, { from: from + 1, to: from + 2 }, text)).toMatchObject({ ok: true })
    expect(checkQuote(dmn, { from: row(8).from, to: row(8).to }, text)).toMatchObject({ ok: false, problem: 'lines_wrong', places: [{ from, to }] })
    // lines past the end of the file, too
    expect(checkQuote(dmn, { from: 9000, to: 9001 }, text)).toMatchObject({ ok: false, problem: 'lines_wrong', places: [{ from, to }] })
  })
  test("the file's own lines are the evidence as before, and invented words are not found", () => {
    const { from } = row(1)
    expect(checkQuote(dmn, { from, to: from }, dmn.lines[from - 1]!)).toMatchObject({ ok: true })
    expect(checkQuote(dmn, { from, to: from }, null)).toMatchObject({ ok: true })
    expect(checkQuote(dmn, { from, to: from }, '| 1 | < 100 | any | 50 |')).toMatchObject({ ok: false, problem: 'quote_not_found' })
  })
  test('the words of a file that has none are never asked for when its lines are right', () => {
    const asked: string[] = []
    const code = { lines: ['const limit = 500', 'const other = 1'], inWords: () => (asked.push('words'), null) }
    expect(checkQuote(code, { from: 1, to: 1 }, 'const limit = 500')).toMatchObject({ ok: true })
    expect(checkQuote(code, { from: 2, to: 2 }, 'const limit = 500')).toMatchObject({ ok: false, problem: 'lines_wrong' })
    expect(asked).toEqual([])
    expect(checkQuote(code, { from: 1, to: 1 }, 'const limit = 900')).toMatchObject({ ok: false, problem: 'quote_not_found' })
    expect(asked).toEqual(['words'])
  })
})

test('overlaps: one line in common is enough', () => {
  expect(overlaps({ from: 1, to: 3 }, { from: 3, to: 9 })).toBe(true)
  expect(overlaps({ from: 1, to: 3 }, { from: 4, to: 9 })).toBe(false)
  expect(overlaps({ from: 5, to: 5 }, { from: 1, to: 9 })).toBe(true)
})
