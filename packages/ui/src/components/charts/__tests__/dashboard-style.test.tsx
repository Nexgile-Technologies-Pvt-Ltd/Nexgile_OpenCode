import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DESIGN_STYLES } from '@nexgile/shared/artifacts/design-styles'
import { checkDashboard, compileDataArtifact, kpiUnitParts, withKpiUnit, type KpiTile } from '../data-artifact'
import { chipGround, dashboardLook, hexContrast } from '../dashboard-style'
import { CHART_MIN_CONTRAST } from '../chart-palette'
import { DataArtifactRenderer } from '../DataArtifactRenderer'

/**
 * ART-56 (#293): dashboards in the design styles, with a header band and four kinds of KPI card.
 */

const TABLES = { monthly: { columns: ['month', 'revenue', 'churn'], rows: [['Jul', 3.1, 2.4], ['Aug', 3.6, 2.1], ['Sep', 4.2, 1.8]] } }

const kpis = (...tiles: object[]) => compileDataArtifact({ tiles: tiles.map(t => ({ kind: 'kpi', label: 'X', ...t })), data: { tables: TABLES } }).tiles as KpiTile[]

describe('KPI variants', () => {
  it('picks the variant from what the tile gives', () => {
    const [plain, spark, progress, accent] = kpis({ value: 12 }, { value: 12, trend: [1, 2, 3] }, { value: 40, target: 50 }, { value: 12, variant: 'accent' })
    expect(plain!.variant).toBe('plain')
    expect(spark!.variant).toBe('sparkline')
    expect(spark!.trend).toEqual([1, 2, 3])
    expect(progress!.variant).toBe('progress')
    expect(progress!.progress).toBe(0.8)
    expect(progress!.targetLabel).toBe('50')
    expect(accent!.variant).toBe('accent')
  })

  it('reads a sparkline from the KPI column or a trend column', () => {
    const [own, other] = kpis(
      { variant: 'sparkline', table: 'monthly', column: 'revenue' },
      { table: 'monthly', column: 'revenue', trendColumn: 'churn' },
    )
    expect(own!.trend).toEqual([3.1, 3.6, 4.2])
    expect(own!.value).toBe('4.2')
    expect(other!.variant).toBe('sparkline')
    expect(other!.trend).toEqual([2.4, 2.1, 1.8])
  })

  it('caps progress at the target and keeps a target label', () => {
    const [over] = kpis({ value: 120, target: 100, unit: 'deals', targetLabel: '100 deals by Q4' })
    expect(over!.progress).toBe(1)
    expect(over!.targetLabel).toBe('100 deals by Q4')
    expect(kpis({ value: 3, target: 4, unit: 'k' })[0]!.targetLabel).toBe('4k')
    expect(kpis({ value: 30, target: 50, unit: '$K' })[0]!.targetLabel).toBe('$50K')
  })

  it('puts a currency sign before the number and a magnitude after it', () => {
    expect(kpiUnitParts('$')).toEqual({ prefix: '$', suffix: '', word: '' })
    expect(kpiUnitParts('$K')).toEqual({ prefix: '$', suffix: 'K', word: '' })
    expect(kpiUnitParts('M')).toEqual({ prefix: '', suffix: 'M', word: '' })
    expect(kpiUnitParts('%')).toEqual({ prefix: '', suffix: '%', word: '' })
    expect(kpiUnitParts('USD/mo')).toEqual({ prefix: '', suffix: '', word: 'USD/mo' })
    expect(kpiUnitParts('€ per seat')).toEqual({ prefix: '€', suffix: '', word: 'per seat' })
    expect(kpiUnitParts(undefined)).toEqual({ prefix: '', suffix: '', word: '' })
    expect(withKpiUnit('86', '$')).toBe('$86')
    expect(withKpiUnit('—', '$')).toBe('—')
  })

  it('colours a delta by whether it is good news', () => {
    const [up, upBad, down, downGood, flat] = kpis(
      { delta: '+12%' },
      { delta: '+12%', goodWhen: 'down' },
      { delta: '-3%' },
      { delta: '−0.6 pts', goodWhen: 'down' },
      { delta: '0%' },
    )
    expect([up, upBad, down, downGood, flat].map(t => t!.sentiment)).toEqual(['good', 'bad', 'bad', 'good', 'neutral'])
  })

  it('says what a variant is missing', () => {
    expect(() => kpis({ variant: 'sparkline', value: 1 })).toThrow('a sparkline KPI needs "trend"')
    expect(() => kpis({ variant: 'progress', value: 1 })).toThrow('non-zero "target"')
    expect(() => kpis({ variant: 'progress', value: 'n/a', target: 3 })).toThrow('a number as "value"')
    expect(() => kpis({ variant: 'ring', value: 1 })).toThrow('use plain, accent, sparkline, progress')
    expect(() => kpis({ value: 1, goodWhen: 'left' })).toThrow('"goodWhen" is "up" or "down"')
  })
})

describe('style and header', () => {
  it('takes a style by id or name, and the header fields at the top or under "header"', () => {
    const a = compileDataArtifact({ style: 'Editorial', kicker: 'Finance', period: 'Q3 2026', asOf: '2026-10-01T09:00:00Z', tiles: [{ kind: 'kpi', label: 'A', value: 1 }] })
    expect(a.style).toBe('editorial')
    expect(a.header).toEqual({ kicker: 'Finance', period: 'Q3 2026', asOf: '2026-10-01T09:00:00Z' })
    const b = compileDataArtifact({ header: { period: 'Last 30 days' }, tiles: [{ kind: 'kpi', label: 'A', value: 1 }] })
    expect(b.header).toEqual({ period: 'Last 30 days' })
    expect(b.style).toBeUndefined()
    expect(compileDataArtifact({ tiles: [{ kind: 'kpi', label: 'A', value: 1 }] }).header).toBeUndefined()
  })

  it('draws an unknown style in the app look and reports it', () => {
    const compiled = compileDataArtifact({ style: 'neon', tiles: [{ kind: 'kpi', label: 'A', value: 1 }] })
    expect(compiled.style).toBeUndefined()
    expect(compiled.unknownStyle).toBe('neon')
    const findings = checkDashboard(compiled)
    expect(findings.map(f => f.rule)).toEqual(['style'])
    expect(findings[0]!.message).toContain('studio, editorial')
  })
})

describe('the look of every style', () => {
  for (const style of DESIGN_STYLES) {
    for (const scheme of ['light', 'dark'] as const) {
      it(`${style.id} ${scheme}: chart colours 3:1 and chips 4.5:1 on the cards`, () => {
        const look = dashboardLook(style.id, scheme)!
        const c = scheme === 'dark' ? style.dark : style.light
        expect(look.paper).toBe(c.surface)
        expect(look.palette.length).toBeGreaterThanOrEqual(6)
        for (const colour of look.palette) expect(hexContrast(colour, look.paper)).toBeGreaterThanOrEqual(CHART_MIN_CONTRAST)
        for (const colour of [c.good, c.bad]) expect(hexContrast(colour, chipGround(colour, c.surface))).toBeGreaterThanOrEqual(4.5)
        expect(hexContrast(c.muted, c.surface)).toBeGreaterThanOrEqual(4.5)
        expect(hexContrast(c.accent, c.accentSoft)).toBeGreaterThanOrEqual(4.5)
      })
    }
  }

  it('has no look without a style', () => {
    expect(dashboardLook(undefined, 'light')).toBeUndefined()
    expect(dashboardLook('neon', 'dark')).toBeUndefined()
  })
})

describe('the renderer', () => {
  const spec = {
    title: 'Q3 revenue',
    style: 'studio',
    kicker: 'Finance',
    description: 'Revenue and churn for the quarter.',
    period: 'Jul – Sep 2026',
    asOf: '2026-10-01T09:00:00Z',
    tiles: [
      { kind: 'kpi', label: 'Revenue', value: '$4.2M', delta: '+24%', variant: 'accent' },
      { kind: 'kpi', label: 'MRR', table: 'monthly', column: 'revenue', variant: 'sparkline', unit: '$M' },
      { kind: 'kpi', label: 'Churn', value: '1.8%', delta: '-0.3 pts', goodWhen: 'down' },
      { kind: 'kpi', label: 'Deals', value: 42, target: 50 },
      { kind: 'table', title: 'Monthly', table: 'monthly' },
    ],
    data: { tables: TABLES },
  }

  it('draws the band, the style and each variant', () => {
    const html = renderToStaticMarkup(<DataArtifactRenderer content={JSON.stringify(spec)} scheme="light" />)
    expect(html).toContain('data-style="studio"')
    expect(html).toContain('--art-paper:#FFFFFF')
    expect(html).toContain('data-testid="data-header"')
    expect(html).toContain('>Finance<')
    expect(html).toContain('<h2')
    expect(html).toContain('Jul – Sep 2026')
    expect(html).toContain('data-variant="accent"')
    expect(html).toContain('data-testid="data-kpi-sparkline"')
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="84"')
    expect(html).toContain('data-sentiment="good"')
    expect(html.match(/data-sentiment="good"/g)).toHaveLength(2)
    // "$M" puts the sign before the MRR and the magnitude after it
    expect(html).toMatch(/>\$(?:<!-- -->)?[\d.,]+(?:<!-- -->)?M</)
  })

  it('keeps the plain look and no band without a style or header', () => {
    const html = renderToStaticMarkup(
      <DataArtifactRenderer content={JSON.stringify({ description: 'Plain.', tiles: [{ kind: 'kpi', label: 'A', value: 1 }] })} scheme="dark" />,
    )
    expect(html).not.toContain('data-testid="data-header"')
    expect(html).not.toContain('data-style=')
    expect(html).toContain('data-testid="data-description"')
  })
})
