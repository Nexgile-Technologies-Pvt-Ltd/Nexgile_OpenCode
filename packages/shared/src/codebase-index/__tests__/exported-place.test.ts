/** DBR-9: how the evidence of a rule names an object of an export, and how its place is told from one in code. */
import { describe, expect, it } from 'bun:test'
import { isExportedPlace, objectLabel } from '../readers/exports/place.ts'

const ID = `sys_script ${'8a'.repeat(16)}`

describe('an object of an export as evidence names it', () => {
  it('says what it is, its name, its id and the day', () => {
    expect(objectLabel('Business rule', 'Large requests', ID, '2026-11-03')).toBe(`Business rule "Large requests" (${ID}, export of 2026-11-03)`)
    expect(objectLabel('Tolerance', 'PP: price', 'T169G 1000/PP', null)).toBe('Tolerance "PP: price" (T169G 1000/PP)')
  })

  it('a name is cut, never the id or the day; nothing is longer than evidence can keep', () => {
    const long = objectLabel('Business rule', '🙂 長い'.repeat(80), ID, '2026-11-03')
    expect(long).toEndWith(`…" (${ID}, export of 2026-11-03)`)
    expect(long.length).toBeLessThanOrEqual(200)
    const id = objectLabel('Mandatory column', 'A', `attribute ${'x'.repeat(300)}`, '2026-11-03')
    expect(id).toHaveLength(200)
    for (const label of [long, id]) expect(isExportedPlace('a.xml', label)).toBe(true)
  })
})

describe('a place in an export', () => {
  it('is told by the ending, and in XML by the object', () => {
    for (const path of ['crm/Purchasing_1_2_0_5.zip', 'A.ZIP', 'sap/data/t169g.tabu.json']) expect([path, isExportedPlace(path)]).toEqual([path, true])
    const object = objectLabel('Business rule', 'Large (new) requests', ID, '2026-11-03')
    expect(isExportedPlace('now/set.xml', object)).toBe(true)
    expect(isExportedPlace('now/set.xml', objectLabel('Service level', 'P1', ID, null))).toBe(true)
  })

  it('no routine of code is one', () => {
    for (const routine of [null, undefined, '', 'mayRefund', 'Refunds.mayRefund(order: Order, days: number)', 'PayrollRun (class)', 'test "a rule" (async () => {', 'Order approval', 'onSave("x") (y)']) expect([routine, isExportedPlace('config/spring.xml', routine)]).toEqual([routine, false])
    expect(isExportedPlace('src/a.ts', objectLabel('Business rule', 'A', ID, null))).toBe(false)
    expect(isExportedPlace('data/rows.json', null)).toBe(false)
  })
})
