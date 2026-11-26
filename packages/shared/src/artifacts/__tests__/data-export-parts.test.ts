/**
 * Parity audit, 25 Nov 2026: Export offered PNG for a dashboard with KPIs and a table but no chart,
 * and the export failed ("has no chart to export"). `dataExportParts` says what each of a
 * dashboard's exports has to write, so the menus leave out a format with nothing in it.
 */
import { describe, expect, it } from 'bun:test'
import { dataExportHasParts, dataExportParts } from '../data.ts'

const WEEKS = { columns: ['week', 'visits'], rows: [['W1', 300], ['W2', 900]] }
const dashboard = (tiles: object[], tables: Record<string, object> = { weeks: WEEKS }) => JSON.stringify({ tiles, data: { tables } })

describe('dataExportParts', () => {
  it('counts charts for PNG and SVG and tables for CSV, as the export builds them', () => {
    const kpisAndTable = dashboard([{ kind: 'kpi', label: 'Visits', value: 1200 }, { kind: 'table', table: 'weeks' }])
    expect(dataExportParts(kpisAndTable)).toEqual({ charts: 0, tables: 1 })
    expect(dataExportHasParts(kpisAndTable, 'png')).toBe(false)
    expect(dataExportHasParts(kpisAndTable, 'svg')).toBe(false)
    expect(dataExportHasParts(kpisAndTable, 'csv')).toBe(true)

    const charted = dashboard([{ kind: 'chart', table: 'weeks', x: 'week', y: 'visits' }, { kind: 'chart', table: 'weeks', x: 'week', y: 'visits', chart: 'line' }])
    expect(dataExportParts(charted)).toEqual({ charts: 2, tables: 1 })
    expect(dataExportHasParts(charted, 'png')).toBe(true)
  })

  it('counts table tiles for CSV only when the dashboard names no tables', () => {
    const kpisOnly = JSON.stringify({ tiles: [{ kind: 'kpi', label: 'Visits', value: 1200 }] })
    expect(dataExportParts(kpisOnly)).toEqual({ charts: 0, tables: 0 })
    expect(dataExportHasParts(kpisOnly, 'csv')).toBe(false)
  })

  it('says nothing about content it cannot read, so the export itself explains', () => {
    expect(dataExportParts('{ not json')).toBeUndefined()
    expect(dataExportHasParts('{ not json', 'png')).toBe(true)
    expect(dataExportHasParts(dashboard([{ kind: 'kpi', label: 'X', value: 1 }]), 'pdf')).toBe(true)
  })
})
