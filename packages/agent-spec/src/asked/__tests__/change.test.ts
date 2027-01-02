/** By how many percent something has changed, and what it has changed from (#2481). */
import { describe, expect, test } from 'bun:test'
import { checkQuestion, exprChangedFrom, hasChange, workOnLines } from '../index.ts'
import { asked, ASKABLE, read, TODAY } from './world.ts'

const MAY = "turnover FILTER (WHERE during('2027-05'))"
const APRIL = "turnover FILTER (WHERE during('2027-04'))"
/** What the first part of the formula that is a change has changed from, as somebody reads it. */
function from(formula: string): string | null {
  const [column] = asked(`SELECT ${formula} AS x FROM order`).columns
  const walk = (expr: Parameters<typeof exprChangedFrom>[0]): string | null => {
    const found = exprChangedFrom(expr)
    return found ? read(found) : expr.kind === 'math' ? (walk(expr.left) ?? walk(expr.right)) : expr.kind === 'minus' ? walk(expr.of) : null
  }
  const expr = (column!.from as { formula: Parameters<typeof walk>[0] }).formula
  expect(hasChange(expr)).toBe(walk(expr) !== null)
  return walk(expr)
}

test('what something has changed from, in each way to write it', () => {
  const april = read((asked(`SELECT ${APRIL} AS x FROM order`).columns[0]!.from as { formula: Parameters<typeof exprChangedFrom>[0] }).formula)
  for (const formula of [
    `100 * (${MAY} - ${APRIL}) / ${APRIL}`, `(${MAY} - ${APRIL}) / ${APRIL}`, `100.0 * (${MAY} - ${APRIL}) / ${APRIL}`, `(${MAY} - ${APRIL}) * 100 / ${APRIL}`, `(${MAY} - ${APRIL}) / ${APRIL} * 100`, `100 * ((${MAY} - ${APRIL}) / ${APRIL})`, `-100 * (${MAY} - ${APRIL}) / ${APRIL}`,
    `100 * ${MAY} / ${APRIL} - 100`, `${MAY} / ${APRIL} - 1`, `100 * (${MAY} / ${APRIL} - 1)`, `round(100 * (${MAY} - ${APRIL}) / ${APRIL}, 1)`, `${MAY} * 100 / ${APRIL} - 100`,
    // by how much it fell
    `100 * (${APRIL} - ${MAY}) / ${APRIL}`, `1 + (${MAY} - ${APRIL}) / ${APRIL}`,
  ]) expect([formula, from(formula)]).toEqual([formula, april])
  expect(from("100 * (sum(net_amount) FILTER (WHERE region = 'DE') - min(net_amount)) / min(net_amount)")).toBe('min(t0.net_amount)')
})
test('a share, a rate and a difference are no change', () => {
  for (const formula of [
    `100 * ${MAY} / turnover`, `${MAY} - ${APRIL}`, `(${MAY} - ${APRIL}) / count(*)`, `(${MAY} - ${APRIL}) / 1000`, "1 - count(*) FILTER (WHERE state = 'open') / count(*)", 'turnover / count(*) - 5', 'turnover / 100 - 1',
    // what is left of the turnover, out of the turnover: another number is taken off
    '100 * (sum(net_amount) - min(net_amount)) / sum(net_amount)',
  ]) expect([formula, from(formula)]).toEqual([formula, null])
})

describe('what is worked out of the lines', () => {
  test('has no percentage from 0 or from a loss, and says why', () => {
    const question = asked(`SELECT region, ${MAY} AS now, ${APRIL} AS before, 100 * (${MAY} - ${APRIL}) / ${APRIL} AS growth FROM order GROUP BY region`)
    // the lines as a source gives them, with what is worked out from its sums already
    const { notes } = workOnLines(question, [['DE', '50', '-100', null], ['FR', '120', '100', '20']], false)
    expect(notes).toEqual(['"growth" has no number in 1 of these 2 lines, because what it has changed from is 0 or less there, and from that nothing changes by a percentage. Say so, and do not write 0.'])
    expect(workOnLines(question, [['FR', '120', '100', '20']], false).notes).toEqual([])
  })
  test('also where the lines themselves have both', () => {
    const growth = '100 * (now - before) / before'
    const of = (columns: string, lines: string[][]) => {
      const found = checkQuestion(`SELECT ${columns} FROM (SELECT region, ${MAY} AS now, ${APRIL} AS before FROM order GROUP BY region) x`, ASKABLE, { today: TODAY, limit: 1000, overLines: 50_000 })
      if (!found.ok) throw new Error(found.problems[0]!.message)
      return workOnLines(found.question, lines, false).rows
    }
    const LINES = [['DE', '50', '-100'], ['FR', '120', '100'], ['IT', '-200', '-100'], ['AT', '5', '0']]
    expect(of(`min(${growth}) AS least, max(${growth}) AS most, count(${growth}) AS n`, LINES)).toEqual([['20', '20', '1']])
    expect(of('100 * (sum(now) - sum(before)) / sum(before) AS growth', LINES)).toEqual([[null]])
    expect(of('100 * (sum(now) - sum(before)) / sum(before) AS growth', LINES.slice(1, 2))).toEqual([['20']])
  })
})
