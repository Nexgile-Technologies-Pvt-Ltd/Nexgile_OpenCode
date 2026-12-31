/** EVR-1: a kind of message as one switch over all of its types, and a time of day as a browser writes it. */
import { describe, expect, test } from 'bun:test'
import { NOTIFICATION_TYPES_PUBLIC, PUSH_KINDS } from '@nexgile/platform-client'
import { withRow, type PreferenceRow } from '../../preferences'
import { clockOf, kindCell, kindChange, kindsOf, minuteOf } from '../kinds'

const all = kindsOf(NOTIFICATION_TYPES_PUBLIC)
const of = (kind: string) => all.find((k) => k.kind === kind)!.types
const apply = (rows: readonly PreferenceRow[], changes: ReturnType<typeof kindChange>) => changes.reduce<PreferenceRow[]>((r, c) => withRow(r, c.change), [...rows])

describe('the four kinds', () => {
  test('all four, in the order of the page, each with types; a page without one leaves it out', () => {
    expect(all.map((k) => k.kind)).toEqual([...PUSH_KINDS])
    expect(all.every((k) => k.types.length > 0)).toBe(true)
    expect(kindsOf(of('budget')).map((k) => k.kind)).toEqual(['budget'])
    expect(kindsOf([])).toEqual([])
  })

  test('at first, on phones and computers: everything but the budget', () => {
    expect(all.map((k) => `${k.kind} ${kindCell([], null, k.types, 'push').value}`)).toEqual(['waits on', 'finished on', 'budget off', 'named on'])
  })

  test('a press turns all on where some are off, and all off where all are on; it sends only what changes', () => {
    const waits = of('waits')
    const cell = (rows: PreferenceRow[]) => kindCell(rows, null, waits, 'push')
    const off = kindChange([], null, cell([]), 'push')
    expect(off).toHaveLength(waits.length)
    expect(off.every((c) => !c.change.enabled && c.change.orgId === null)).toBe(true)
    const rows = apply([], off)
    expect(cell(rows).value).toBe('off')
    const some = apply(rows, off.slice(0, 1).map((c) => ({ ...c, change: { ...c.change, enabled: true } })))
    expect(cell(some).value).toBe('some')
    const on = kindChange(some, null, cell(some), 'push')
    expect(on).toHaveLength(waits.length - 1)
    expect(cell(apply(some, on)).value).toBe('on')
  })

  test('an email that is always sent is no choice: it is not changed and does not make the kind differ', () => {
    for (const { types } of all) {
      const locked = types.filter((info) => info.mandatory)
      const cell = kindCell([], null, types, 'email')
      expect(cell.types.some((info) => locked.includes(info))).toBe(false)
      const rows = apply([], kindChange([], null, cell, 'email'))
      expect(['on', 'off']).toContain(kindCell(rows, null, types, 'email').value)
    }
  })

  test('one organisation set apart does not change what stands for all', () => {
    const [first] = of('finished')
    const rows: PreferenceRow[] = [{ orgId: 'o1', type: first!.type, channel: 'push', enabled: false }]
    expect(kindCell(rows, null, of('finished'), 'push').value).toBe('on')
  })
})

test('a time of day', () => {
  expect([0, 450, 1140, 1439].map(clockOf)).toEqual(['00:00', '07:30', '19:00', '23:59'])
  expect(['00:00', '7:30', '19:00', '23:59', '19:00:00'].map(minuteOf)).toEqual([0, 450, 1140, 1439, 1140])
  expect(['', '24:00', '12:60', '1200', 'noon', '-1:00'].map(minuteOf)).toEqual([null, null, null, null, null, null])
})
