import { describe, expect, it } from 'bun:test'
import { kpiColumns, sharedProvenance } from '../dashboard-layout'

describe('kpiColumns: KPI rows never leave one card alone', () => {
  it('four cards: 4 when wide, 2 + 2 when three would fit, one a row when narrow', () => {
    expect(kpiColumns(4, 1200)).toBe(4)
    expect(kpiColumns(4, 490)).toBe(2) // three fit at 150 px, so 3 + 1 would follow
    expect(kpiColumns(4, 330)).toBe(2)
    expect(kpiColumns(4, 200)).toBe(1)
  })
  it('three cards: 3 in a row when they fit, else 2 (the last spans), else 1', () => {
    expect(kpiColumns(3, 600)).toBe(3)
    expect(kpiColumns(3, 330)).toBe(2)
    expect(kpiColumns(3, 160)).toBe(1)
  })
  it('never more than four, never more than the count, never zero', () => {
    expect(kpiColumns(6, 2000)).toBe(3) // 3 + 3, not 4 + 2
    expect(kpiColumns(5, 2000)).toBe(3)
    expect(kpiColumns(2, 2000)).toBe(2)
    expect(kpiColumns(1, 2000)).toBe(1)
    expect(kpiColumns(0, 2000)).toBe(1)
    expect(kpiColumns(4, 0)).toBe(1)
  })
})

describe('sharedProvenance: one source line when every tile says the same', () => {
  const at = '2026-11-20T07:48:00Z'
  it('the same source and time on every tile is shared', () => {
    expect(sharedProvenance([{ source: 'chat', asOf: at }, { source: 'chat', asOf: at }])).toEqual({ source: 'chat', asOf: at })
  })
  it('a tile with another source, or none, keeps the lines per tile', () => {
    expect(sharedProvenance([{ source: 'chat', asOf: at }, { source: 'csv', asOf: at }])).toBeUndefined()
    expect(sharedProvenance([{ source: 'chat', asOf: at }, {}])).toBeUndefined()
    expect(sharedProvenance([{}, {}])).toBeUndefined()
    expect(sharedProvenance([])).toBeUndefined()
  })
})
