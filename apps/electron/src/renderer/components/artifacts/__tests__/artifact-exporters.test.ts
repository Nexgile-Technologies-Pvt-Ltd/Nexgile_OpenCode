/**
 * The Export menus leave out a format with nothing to write: a dashboard with no chart offers no
 * PNG or SVG, one with no table no CSV (parity audit, 25 Nov 2026: PNG was offered and failed).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { DEFAULT_ARTIFACTS_POLICY } from '@nexgile/shared/artifacts/policy'
import { allowedArtifactExportersFor, registerAppArtifactExporters } from '../artifact-exporters'

const off = registerAppArtifactExporters()
afterAll(() => off())

const WEEKS = { columns: ['week', 'visits'], rows: [['W1', 300], ['W2', 900]] }
const formats = (type: string, content?: string | null) => allowedArtifactExportersFor(type, DEFAULT_ARTIFACTS_POLICY, undefined, content).map(e => e.id)

describe('allowedArtifactExportersFor', () => {
  it('offers no PNG or SVG for a dashboard without a chart', () => {
    const noChart = JSON.stringify({ tiles: [{ kind: 'kpi', label: 'Visits', value: 1200 }, { kind: 'table', table: 'weeks' }], data: { tables: { weeks: WEEKS } } })
    expect(formats('data', noChart)).toEqual(['data-csv'])
  })

  it('offers every format for a dashboard with a chart and a table, and while its content is not read yet', () => {
    const full = JSON.stringify({ tiles: [{ kind: 'chart', table: 'weeks', x: 'week', y: 'visits' }], data: { tables: { weeks: WEEKS } } })
    expect(formats('data', full)).toEqual(['data-png', 'data-svg', 'data-csv'])
    expect(formats('data')).toEqual(['data-png', 'data-svg', 'data-csv'])
    expect(formats('data', null)).toEqual(['data-png', 'data-svg', 'data-csv'])
  })

  it('offers no CSV for a dashboard with KPIs alone, and leaves other types as they were', () => {
    expect(formats('data', JSON.stringify({ tiles: [{ kind: 'kpi', label: 'Visits', value: 1200 }] }))).toEqual([])
    expect(formats('doc', '# Brief')).toEqual(['doc-md', 'doc-pdf', 'doc-docx', 'doc-html'])
  })
})
