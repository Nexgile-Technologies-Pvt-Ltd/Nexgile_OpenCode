/** Credit notes taken off with CASE: it was refused, and the small model gave up over it. */
import { describe, expect, test } from 'bun:test'
import { object } from '../../meanings/across/__tests__/company.ts'
import type { Expr } from '../../expr/tree.ts'
import { askableOf, checkQuestion } from '../index.ts'

type Field = Parameters<typeof object>[3][string]
const show = (more: object = {}) => ({ type: 'string', agents_may: ['show', 'group'], ...more }) as Field
const all = askableOf({
  objects: { bill: { ...object('bill', 'erp', ['no'], { no: show(), kind: show(), state: show(), day: show({ format: 'date' }), net: { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] } as Field, rate: { type: 'string', format: 'decimal', agents_may: ['show'] } as Field, pieces: { type: 'integer', agents_may: ['show', 'add_up'] } as Field }), title: 'Bill' } },
  links: {}, numbers: {}, things: {}, matches: {}, examples: {},
} as never, ['bill'], () => true, ['sales'], { things: [], connections: ['erp'] } as never)

function read(expr: Expr): string {
  switch (expr.kind) {
    case 'reference': return 'path' in expr.reference ? expr.reference.path[0]!.replace('t0.', '') : ''
    case 'literal': return expr.type === 'text' ? `'${expr.value}'` : String(expr.value)
    case 'minus': return `-${read(expr.of)}`
    case 'not': return `not ${read(expr.of)}`
    case 'call': return `${expr.name}(${expr.args.map(read).join(', ')})`
    default: return `(${read(expr.left)} ${expr.op} ${read(expr.right)})`
  }
}
const asked = (formula: string) => {
  const found = checkQuestion(`SELECT ${formula} AS x FROM bill`, all, { today: '2026-12-31', limit: 500 } as never)
  return found.ok ? found.question.columns[0]! : found.problems.map(({ message }) => message).join(' ')
}
const formula = (text: string): string => { const made = asked(text); return typeof made === 'string' ? `no: ${made}` : 'formula' in made.from ? read(made.from.formula) : '' }

describe('a sum with a CASE in it', () => {
  const OFF = '(sum(net) - (2 * sum(net, (kind == \'G\'))))'
  test('takes the credit notes off, however it is written', () => {
    for (const text of [
      "sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END * net)", "sum(net * CASE WHEN kind = 'G' THEN -1 ELSE 1 END)", "sum(CASE WHEN kind = 'G' THEN -net ELSE net END)", "sum(-CASE WHEN kind = 'G' THEN net ELSE -net END)",
      "sum(CASE WHEN kind = 'G' THEN -1 * net ELSE net END)", "sum(CASE kind WHEN 'G' THEN -net ELSE net END)",
    ]) expect([text, formula(text)]).toEqual([text, OFF])
    expect(formula("sum(CASE WHEN kind = 'G' THEN net ELSE -net END)")).toBe("((2 * sum(net, (kind == 'G'))) - sum(net))")
    expect(asked("sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END * net)")).toMatchObject({ unit: 'EUR', kind: 'number' })
  })
  test('with a factor, a condition of its own and a division', () => {
    expect(formula("sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END * net * rate)")).toBe("(sum((net * rate)) - (2 * sum((net * rate), (kind == 'G'))))")
    expect(formula("sum(CASE WHEN kind = 'G' THEN -net ELSE net END / 1000)")).toBe("(sum((net / 1000)) - (2 * sum((net / 1000), (kind == 'G'))))")
    expect(formula("sum(CASE WHEN kind = 'G' THEN -net ELSE net END) FILTER (WHERE state = 'open')")).toBe("(sum(net, (state == 'open')) - (2 * sum(net, ((state == 'open') and (kind == 'G')))))")
    expect(formula("sum(CASE WHEN kind = 'G' THEN -net ELSE net END) / 100")).toBe(`(${OFF} / 100)`)
  })
  test('with other values than a sign', () => {
    expect(formula("sum(CASE WHEN kind = 'G' THEN 0.5 * net ELSE net END)")).toBe("((sum(net) + sum((0.5 * net), (kind == 'G'))) - sum(net, (kind == 'G')))")
    expect(formula("sum(CASE WHEN kind = 'G' THEN 0 ELSE net END)")).toBe("(sum(net) - sum(net, (kind == 'G')))")
    expect(formula("sum(CASE WHEN kind = 'G' THEN NULL ELSE net END)")).toBe("(sum(net) - sum(net, (kind == 'G')))")
    expect(formula("sum(CASE WHEN kind = 'G' THEN net ELSE net END)")).toBe('sum(net)')
    expect(formula("sum(CASE WHEN net > 100 OR state IS NULL THEN -net ELSE net END)")).toBe('(sum(net) - (2 * sum(net, ((net > 100) or is_missing(state)))))')
    expect(formula("sum(CASE WHEN kind = 'R' THEN 1 ELSE 0 END * net)")).toBe("sum(net, (kind == 'R'))")
  })
  test('with several cases, when no row can be in two of them', () => {
    expect(formula("sum(CASE WHEN kind = 'R' THEN net WHEN kind = 'G' THEN -net END)")).toBe("(sum(net, (kind == 'R')) - sum(net, (kind == 'G')))")
    expect(formula("sum(CASE kind WHEN 'R' THEN 1 WHEN 'G' THEN -1 ELSE 0 END * net)")).toBe("(sum(net, (kind == 'R')) - sum(net, (kind == 'G')))")
    expect(formula("sum(CASE WHEN kind = 'R' THEN -net WHEN kind = 'G' THEN -2 * net END)")).toBe("(-sum(net, (kind == 'R')) - sum((2 * net), (kind == 'G')))")
    expect(formula("sum(CASE WHEN kind = 'R' THEN 0 WHEN kind = 'G' THEN 0 END)")).toStartWith('no: ')
    expect(formula("sum(CASE WHEN kind = 'R' THEN net WHEN state = 'open' THEN -net END)")).toStartWith('no: ')
    expect(formula("sum(CASE WHEN kind = 'R' THEN net WHEN kind = 'R' THEN -net END)")).toStartWith('no: ')
    expect(formula("sum(CASE WHEN kind <> 'R' THEN net WHEN kind <> 'G' THEN -net END)")).toStartWith('no: ')
  })
  test('of rows alone', () => {
    expect(formula("sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END)")).toBe("(count() - (2 * count((kind == 'G'))))")
    expect(formula("sum(CASE WHEN kind = 'G' THEN 3 ELSE 1 END)")).toBe("((count() + (3 * count((kind == 'G')))) - count((kind == 'G')))")
    expect(asked("sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END)")).toMatchObject({ kind: 'whole' })
  })
  test('and everything else stays as it was', () => {
    expect(formula("sum(CASE WHEN kind = 'G' THEN net END)")).toBe("sum(net, (kind == 'G'))")
    expect(formula("sum(CASE WHEN kind = 'G' THEN 1 ELSE 0 END)")).toBe("count((kind == 'G'))")
    expect(formula("avg(CASE WHEN kind = 'G' THEN -net ELSE net END)")).toStartWith('no: ')
    expect(formula("sum(DISTINCT CASE WHEN kind = 'G' THEN -net ELSE net END)")).toStartWith('no: ')
    expect(formula("sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END * CASE WHEN state = 'open' THEN net ELSE 0 END)")).toStartWith('no: ')
    expect(formula("sum(pieces + CASE WHEN kind = 'G' THEN 1 ELSE 2 END)")).toStartWith('no: ')
    expect(formula("sum(net + CASE WHEN kind = 'G' THEN net ELSE 0 END)")).toStartWith('no: ')
  })
})

test('a FILTER inside of the brackets of its sum is the one behind them', () => {
  for (const [early, right] of [
    ["sum(net FILTER (WHERE kind = 'G'))", "sum(net) FILTER (WHERE kind = 'G')"], ["sum(net * rate FILTER (WHERE kind = 'G')) / 100", "sum(net * rate) FILTER (WHERE kind = 'G') / 100"], ["sum(bill.net * bill.rate FILTER (WHERE kind = 'G'))", "sum(net * rate) FILTER (WHERE kind = 'G')"],
    ["sum(year(day) * pieces FILTER (WHERE kind = 'G'))", "sum(year(day) * pieces) FILTER (WHERE kind = 'G')"],
    ["avg(net FILTER (WHERE kind = 'G'))", "avg(net) FILTER (WHERE kind = 'G')"], ["count(* FILTER (WHERE kind = 'G'))", "count(*) FILTER (WHERE kind = 'G')"], ["count(DISTINCT kind FILTER (WHERE net > 1))", 'count(DISTINCT kind) FILTER (WHERE net > 1)'],
  ] as const) { expect(formula(right)).not.toStartWith('no: '); expect([early, formula(early)]).toEqual([early, formula(right)]) }
  expect(formula("sum(net FILTER (WHERE kind = 'G')) FILTER (WHERE state = 'open')")).toStartWith('no: ')
  expect(formula("round(net FILTER (WHERE kind = 'G'), 2)")).toStartWith('no: ')
})

test('a sum with its condition in the brackets, as the map writes the formulas of its numbers, is the one with FILTER', () => {
  for (const condition of ["kind = 'G'", "kind = 'G' AND net > 1", "NOT kind = 'G'", 'net BETWEEN 1 AND 5', "kind IN ('G', 'R')", "kind LIKE 'G%'", 'kind IS NULL', 'is_missing(kind)', "one_of(kind, 'G', 'R')", "during(day, '2026')", "contains(kind, 'G')"]) {
    for (const [name, value] of [['sum', 'net * rate'], ['avg', 'net'], ['max', 'net'], ['count', 'DISTINCT kind'], ['count_different', 'kind']]) {
      const right = formula(`${name}(${value}) FILTER (WHERE ${condition})`)
      expect(right).not.toStartWith('no: ')
      expect([name, condition, formula(`${name}(${value}, ${condition})`)]).toEqual([name, condition, right])
    }
  }
  expect(formula("-sum(net, kind = 'G') + sum(net, kind <> 'G')")).toBe(formula("-sum(net) FILTER (WHERE kind = 'G') + sum(net) FILTER (WHERE kind <> 'G')"))
  // two values are two, two conditions are not put together, and a name in place of a condition is none
  for (const no of ['sum(net, rate)', "sum(net, kind = 'G') FILTER (WHERE net > 1)", "sum(net, kind = 'G', net > 1)", "round(sum(net), kind = 'G')"]) expect([no, formula(no).slice(0, 4)]).toEqual([no, 'no: '])
  expect(formula('sum(net, rate)')).toBe('no: "sum" takes one value.')
})
