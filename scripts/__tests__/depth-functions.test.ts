/**
 * WLK-6: the table of all functions, walked in the running product (docs/test-scenarios/depth/walks/all-functions.md), has
 * each of the 159 once, with a state, a picture of its own and the day it was done; and the numbers above the table are
 * those of its rows.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { countFunctions, FUNCTIONS, FUNCTIONS_FILE, readFunctions } from '../specs-depth/functions-table.ts'

const PICTURE = (n: number) => `[picture](https://raw.githubusercontent.com/o/r/pictures/WLK-6/${String(n).padStart(3, '0')}.png)`
const row = (n: number, over: Partial<Record<'what' | 'before' | 'day' | 'state' | 'picture' | 'seen', string>> = {}) => {
  const cells = { what: `Function ${n}`, before: 'there', day: '2027-01-04', state: 'yes', picture: PICTURE(n), seen: 'It works', ...over }
  return `| ${n} | ${cells.what} | ${cells.before} | ${cells.day} | ${cells.state} | ${cells.picture} | ${cells.seen} |`
}
const table = (change: Record<number, Parameters<typeof row>[1] | null> = {}) =>
  Array.from({ length: FUNCTIONS }, (_, i) => (change[i + 1] === null ? '' : row(i + 1, change[i + 1] ?? {}))).join('\n')

describe('the table of all functions', () => {
  const text = readFileSync(FUNCTIONS_FILE, 'utf8')
  const { rows, problems } = readFunctions(text)

  test('has each of the 159 once, with its state, its picture and its day', () => {
    expect(problems).toEqual([])
    expect(rows).toHaveLength(FUNCTIONS)
  })

  test('was not walked in the future', () => {
    const tomorrow = new Date(Date.now() + 24 * 3_600_000).toISOString().slice(0, 10)
    expect(rows.filter((r) => r.day > tomorrow).map((r) => r.number)).toEqual([])
  })

  test('says the same numbers above it as in its rows', () => {
    const { before, now } = countFunctions(rows)
    expect(text).toContain(`| Works | ${before.there} | ${now.yes} |`)
    expect(text).toContain(`| Works in part, or has an open issue | ${before['in part']} | ${now.issue} |`)
    expect(text).toContain(`| Missing | ${before.missing} | 0 |`)
    expect(text).toContain(`| Waits for a decision of the owner | 0 | ${now.waits} |`)
  })
})

describe('a table that promises more than it holds', () => {
  test('a good one has no problem', () => expect(readFunctions(table()).problems).toEqual([]))
  const cases: [string, Parameters<typeof table>[0], string][] = [
    ['a line is missing', { 7: null }, 'function 7 stands 0 times in the table'],
    ['a line without a picture', { 7: { picture: '' } }, 'line 7: no picture'],
    ['a line with the picture of another', { 7: { picture: PICTURE(8) } }, 'line 7: shows the picture of 8'],
    ['a line without a state', { 7: { state: '' } }, 'line 7: "" is neither yes nor an issue'],
    ['a "no" without its issue', { 7: { state: 'no' } }, 'line 7: "no" is neither yes nor an issue'],
    ['a day before the walk', { 7: { day: '2026-12-30' } }, 'line 7: was walked on 2026-12-30, before the product was finished'],
    ['a day that does not exist', { 7: { day: '2027-13-01' } }, 'line 7: "2027-13-01" is no day'],
    ['nothing was seen', { 7: { seen: '' } }, 'line 7: does not say what was seen'],
    ['one function under two numbers', { 7: { what: 'function 6' } }, 'functions 6 and 7 have the same name'],
  ]
  for (const [name, change, problem] of cases) test(name, () => expect(readFunctions(table(change)).problems).toEqual([problem]))
  test('a line that stands twice', () => expect(readFunctions(`${table()}\n${row(7)}`).problems).toContain('function 7 stands 2 times in the table'))
  test('an open issue and a decision of the owner count apart from what works', () => {
    const { rows, problems } = readFunctions(table({ 7: { state: 'no, [#12](https://github.com/o/r/issues/12)' }, 8: { state: 'waits for the owner, [#13](https://github.com/o/r/issues/13)' } }))
    expect(problems).toEqual([])
    expect(countFunctions(rows).now).toEqual({ yes: FUNCTIONS - 2, issue: 1, waits: 1 })
  })
})
