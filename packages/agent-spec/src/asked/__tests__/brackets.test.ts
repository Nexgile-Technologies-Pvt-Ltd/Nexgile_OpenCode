/** AND binds before OR (#2481): "overdue on 1 December" came as 3.5 million in place of 1.4, because a pair of brackets was forgotten. */
import { describe, expect, test } from 'bun:test'
import { parseQuery } from '../parse.ts'

const said = (where: string): string => {
  const found = parseQuery(`SELECT count(*) AS n FROM invoice WHERE ${where}`, { mayChoose: true })
  return found.ok ? '' : found.problem.message
}

describe('a column on both sides of OR, and AND beside it', () => {
  test('whoever writes no brackets is asked for them, and hears no value of the query', () => {
    for (const where of [
      "paid_on IS NULL OR paid_on >= '2026-12-02' AND cancelled IS NULL AND due_on < '2026-12-01'",
      "due_on < '2026-12-01' AND paid_on IS NULL OR paid_on >= '2026-12-02'",
      "paid_on >= '2026-12-02' OR paid_on IS NULL AND due_on < '2026-12-01'",
      "due_on < '2026-12-01' AND paid_on IS NULL OR paid_on >= '2026-12-02' AND NOT is_test",
      "invoice.paid_on IS NULL OR paid_on >= '2026-12-02' AND NOT is_test",
      "is_missing(paid_on) OR NOT during(paid_on, '2026-12') AND NOT is_test",
      "amount > 5 OR paid_on IS NULL OR paid_on >= '2026-12-02' AND NOT is_test",
      "NOT is_test AND (paid_on IS NULL OR paid_on >= '2026-12-02' AND amount > 5)",
    ]) {
      expect([where, said(where)]).toEqual([where, expect.stringMatching(/^AND binds before OR, and here "paid_on" stands on both sides of OR without brackets, .*\(paid_on … OR paid_on …\) AND …, or, when it is meant so, paid_on … OR \(paid_on … AND …\)\.$/)])
      expect(said(where)).not.toContain('2026')
    }
    expect(said("kind = 'A' OR kind = 'B' AND amount > 5")).toContain('(kind … OR kind …) AND …')
    for (const query of ["SELECT sum(amount) FILTER (WHERE paid_on IS NULL OR paid_on >= '2026-12-02' AND due_on < '2026-12-01') AS n FROM invoice", "SELECT CASE WHEN kind = 'A' OR kind = 'B' AND amount > 5 THEN 'x' END AS k, count(*) AS n FROM invoice GROUP BY 1"]) expect([query, parseQuery(query).ok]).toEqual([query, false])
  })
  test('with brackets either of the two is taken as it stands', () => {
    for (const where of [
      "(paid_on IS NULL OR paid_on >= '2026-12-02') AND due_on < '2026-12-01'",
      "due_on < '2026-12-01' AND (paid_on IS NULL OR paid_on >= '2026-12-02')",
      "paid_on IS NULL OR (paid_on >= '2026-12-02' AND due_on < '2026-12-01')",
      "(due_on < '2026-12-01' AND paid_on IS NULL) OR paid_on >= '2026-12-02'",
    ]) expect([where, said(where)]).toEqual([where, ''])
  })
  test('what says what it means needs none', () => {
    for (const where of [
      "paid_on IS NULL OR paid_on >= '2026-12-02'", "kind = 'A' OR kind = 'B' OR kind = 'C'",
      // two times, and the same two columns on both sides
      "due_on >= '2025-01-01' AND due_on < '2025-04-01' OR due_on >= '2026-01-01' AND due_on < '2026-04-01'", "kind = 'A' AND amount > 5 OR kind = 'B' AND amount > 9", "amount > 5 AND kind = 'A' OR kind = 'B' AND amount > 9",
      // other columns on each side
      "paid_on IS NULL AND due_on < '2026-12-01' OR kind = 'A' AND amount > 5", "is_test OR paid_on IS NULL AND due_on < '2026-12-01'", "a.no = 1 OR b.no = 2 AND amount > 5",
      // two columns against each other belong to neither
      "paid_on > due_on OR paid_on IS NULL AND due_on < '2026-12-01'",
    ]) expect([where, said(where)]).toEqual([where, ''])
  })
})
