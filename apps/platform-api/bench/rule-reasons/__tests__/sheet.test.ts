/** SOU-5: what the comparison finds in the made-up shop before a model is asked. A model can only choose from the candidates, so the right ticket has to be among them. */
import { describe, expect, test } from 'bun:test'
import { candidatesOf, shop, type Known } from '../sheet.ts'

function found(known: Known) {
  const s = shop(known)
  const candidates = candidatesOf(s)
  const rows = s.sheet
    .map((r, i) => ({ r, tickets: candidates[i]!.filter((c) => s.tickets.has(c.wish)).map((c) => c.wish) }))
    .filter(({ r }) => r.tickets.length > 0)
  return {
    rows,
    missing: rows.filter(({ r, tickets }) => !tickets.some((t) => r.tickets.includes(t))).map(({ r }) => r.rule),
    first: rows.filter(({ r, tickets }) => r.tickets.includes(tickets[0] ?? '')).length,
  }
}

describe('the shop, without a model', () => {
  test('the sheet names tickets and files that the shop has, and each rule once', () => {
    const { sheet, tickets, wishes } = shop('files')
    expect(sheet).toHaveLength(102)
    expect(new Set(sheet.map((r) => r.rule)).size).toBe(102)
    expect(sheet.flatMap((r) => r.tickets).filter((t) => !tickets.has(t))).toEqual([])
    const files = new Set(wishes.flatMap((w) => w.files))
    expect([...new Set(sheet.map((r) => `shop:${r.file}`))].filter((f) => !files.has(f))).toEqual([])
  })

  test('with the merged work the right ticket is a candidate of every rule that has one, and the first for nine of ten', () => {
    const { rows, missing, first } = found('files')
    expect(rows).toHaveLength(43)
    expect(missing).toEqual([])
    expect(first / rows.length).toBeGreaterThanOrEqual(0.9)
  })

  test('without any code, by the words alone, it is a candidate of nine rules of ten', () => {
    const { rows, missing } = found('words')
    expect(1 - missing.length / rows.length).toBeGreaterThanOrEqual(0.9)
  })
})
