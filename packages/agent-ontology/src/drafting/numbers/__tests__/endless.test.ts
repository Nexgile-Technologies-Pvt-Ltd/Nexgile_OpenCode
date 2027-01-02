import { expect, test } from 'bun:test'
import type { SaidNumber } from '../../../from-queries/index.ts'
import { lengthsIn, withEnd } from '../index.ts'

const said = (formula: string, where?: string): SaidNumber => ({ object: 'contract', formula, ...(where && { where }) }) as SaidNumber
const ends = (formula: string): string[] => lengthsIn(said(formula)).map(({ longest, end }) => `${end}: ${longest.formula}`)

test('the lengths of a number are the times between two columns that it adds up, each once', () => {
  const one = ['until: max(days_between(since, until))']
  for (const formula of ['average(days_between(since, until))', 'median(days_between(since, until))', 'percentile(days_between(since, until), 0.9)', 'sum(days_between(since, until)) / count()', 'sum(days_between(since, until), kind == "A") / sum(days_between(since, until))', 'max(days_between(since, until))']) expect([formula, ends(formula)]).toEqual([formula, one])
  expect(ends('average(minutes_between(opened, closed)) / 60')).toEqual(['closed: max(days_between(opened, closed))'])
  expect(ends('sum(days_between(since, until) * amount) + sum(days_between(since, paid))')).toEqual([...one, 'paid: max(days_between(since, paid))'])
  expect(ends('average(days_between(today(), contract.until))')).toEqual(['contract.until: max(days_between(today(), contract.until))'])
  // how old something is ends today, and a count adds up no length
  for (const formula of ['average(days_between(since, today()))', 'count(days_between(since, until) > 30)', 'count()', 'sum(amount)', 'average(days_between(2026-01-01, until))', 'not a formula (']) expect([formula, ends(formula)]).toEqual([formula, []])
})
test('the longest one is looked for among the same rows', () => {
  expect(lengthsIn(said('average(days_between(since, until))', 'state != "void"'))[0]!.longest).toEqual(said('max(days_between(since, until))', 'state != "void"'))
})
test('the rows without an end are left out beside what was left out before', () => {
  const where = (before?: string): string | undefined => withEnd(said('count()', before), 'until').where
  expect(where()).toBe('until < 9999-12-31')
  expect(where('state != "void"')).toBe('state != "void" and until < 9999-12-31')
  expect(where('a == 1 and b == 2')).toBe('a == 1 and b == 2 and until < 9999-12-31')
  expect(where('a == 1 or b == 2')).toBe('(a == 1 or b == 2) and until < 9999-12-31')
})
