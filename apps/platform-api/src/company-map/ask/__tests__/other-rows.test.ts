import { describe, expect, test } from 'bun:test'
import { countsOtherRows } from '../other-rows.ts'

const of = (columns: string, rest = "FROM invoice WHERE during(sent_on, '2026-12')") => countsOtherRows(`SELECT ${columns} ${rest}`)

describe('two numbers of one line that are not of the same rows', () => {
  const told = { all: { at: 0, as: 'credit_notes' }, some: { at: 1, as: 'amount', only: "kind = 'G'" } }
  test('are found, however the sum is written', () => {
    for (const amount of [
      "sum(net) FILTER (WHERE kind = 'G')", "-sum(net * rate) FILTER (WHERE kind  =  'G') / 100", "sum(net, kind = 'G')", "sum(CASE WHEN kind = 'G' THEN net ELSE 0 END)", "sum(CASE WHEN kind = 'G' THEN net END) / 100.0",
      "round(coalesce(sum(net) FILTER (WHERE kind = 'G'), 0), 2)", "sum(net) FILTER (WHERE kind = 'G') + sum(tax) FILTER (WHERE kind = 'G')", "avg(net) FILTER (WHERE kind = 'G')",
    ]) expect([amount, of(`count(*) AS credit_notes, ${amount} AS amount`)]).toEqual([amount, told])
    expect(of("sum(net) FILTER (WHERE kind = 'G') AS amount, count(DISTINCT no) AS credit_notes")).toEqual({ all: { ...told.all, at: 1 }, some: { ...told.some, at: 0 } })
    expect(of("count(*) AS credit_notes, sum(CASE WHEN kind = 'G' THEN net END) FILTER (WHERE is_paid) AS amount")?.some.only).toBe('is_paid')
    // and the other way round: all amounts beside the number of some
    expect(of("count(*) FILTER (WHERE kind = 'G') AS credit_notes, sum(net) AS amount")).toEqual({ all: { at: 1, as: 'amount' }, some: { at: 0, as: 'credit_notes', only: "kind = 'G'" } })
    expect(of("region, count(*) AS credit_notes, sum(net) FILTER (WHERE kind = 'G') AS amount", 'FROM invoice GROUP BY region')).toEqual({ all: { ...told.all, at: 1 }, some: { ...told.some, at: 2 } })
  })
  test('are not, where both look at the same rows, or where it is what the question wants', () => {
    for (const columns of [
      'count(*) AS n, sum(net) AS amount', "count(*) FILTER (WHERE kind = 'G') AS n, sum(net) FILTER (WHERE kind = 'G') AS amount",
      // all of them, and those of them that are late
      'count(*) AS n, count(*) FILTER (WHERE is_late) AS late', "sum(net) AS n, sum(net) FILTER (WHERE kind = 'G') AS of_credit_notes",
      // turnover takes credit notes off, and looks at every invoice
      "count(*) AS n, sum(net) FILTER (WHERE kind <> 'G') - sum(net) FILTER (WHERE kind = 'G') AS amount", "count(*) AS n, sum(CASE WHEN kind = 'G' THEN -net ELSE net END) AS amount",
      "count(*) AS n, sum(net) - sum(net) FILTER (WHERE kind = 'G') AS amount",
      // a time of its own
      "count(*) AS n, sum(net) FILTER (WHERE during(sent_on, '2026-11')) AS november", "count(*) AS n, sum(net) FILTER (WHERE sent_on >= '2026-11-01') AS later",
      // a number of the company has its own conditions
      "count(*) AS n, turnover FILTER (WHERE kind = 'G') AS amount", 'count(*) AS n, turnover', 'count(*) AS n', "count(*), sum(net) FILTER (WHERE kind = 'G')", 'this is no',
    ]) expect([columns, of(columns)]).toEqual([columns, null])
    expect(countsOtherRows("SELECT avg(n) FROM (SELECT region, count(*) AS n, sum(net) FILTER (WHERE kind = 'G') AS amount FROM invoice GROUP BY region) AS each")).toBeNull()
  })
})
