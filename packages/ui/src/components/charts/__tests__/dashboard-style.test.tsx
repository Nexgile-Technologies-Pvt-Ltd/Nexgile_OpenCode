import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DESIGN_STYLES, getDesignStyle } from '@nexgile/shared/artifacts/design-styles'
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

  // Parity audit, 25 Nov 2026: a clinic dashboard wrote { value: 186500, unit: "£K" } and showed "£187KK"
  it('writes a magnitude once and keeps the figure the person gave', () => {
    const [revenue, written, small, millions, target, plainK, words] = kpis(
      { value: 186500, unit: '£K' },
      { value: '186.5K', unit: '£K' },
      { value: 186.5, unit: '£K' },
      { value: 1_840_000, unit: '$M' },
      { value: 120_000, target: 200_000, unit: '£K' },
      { value: 250_000, unit: 'K' },
      { value: 186_500, unit: 'USD/mo' },
    )
    expect(revenue!.value).toBe('186.5K')
    expect(revenue!.unit).toBe('£')
    expect(revenue!.number).toBe(186500)
    expect(written!.value).toBe('186.5K')
    expect(written!.unit).toBe('£')
    expect(small!.value).toBe('186.5')
    expect(small!.unit).toBe('£K')
    expect(millions!.value).toBe('1.84M')
    expect(millions!.unit).toBe('$')
    expect(target!.targetLabel).toBe('£200K')
    expect(target!.unit).toBe('£')
    expect(plainK!.value).toBe('250K')
    expect(plainK!.unit).toBeUndefined()
    expect(words!.unit).toBe('USD/mo')
    expect(withKpiUnit('186.5K', '£K')).toBe('£186.5K')
    expect(withKpiUnit('4k', 'k')).toBe('4k')
    expect(withKpiUnit('186.5', '£K')).toBe('£186.5K')
    expect(withKpiUnit('4.6', '%')).toBe('4.6%')

    const html = renderToStaticMarkup(<DataArtifactRenderer content={JSON.stringify({ tiles: [{ kind: 'kpi', label: 'Revenue', value: 186500, unit: '£K' }] })} />)
    expect(html).toContain('£186.5K')
    expect(html).not.toContain('KK')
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

describe('the design system in force wins (brand)', () => {
  const ACME = { name: 'Acme', light: { accent: '#0f766e', paper: '#fffdf8', ink: '#1c1917' }, dark: {}, colors: ['#b45309'], fonts: { display: 'Instrument Serif', text: 'Work Sans' }, radius: '0.25rem' }

  it('reads the brand: roles, kit fonts, radius; leaves out what it cannot use', () => {
    const data = compileDataArtifact({
      brand: { ...ACME, light: { ...ACME.light, muted: 'var(--x)', rule: 'url(x)' }, colors: ['#b45309', 'red; x'], fonts: { display: 'Comic Sans', text: 'Work Sans' } },
      tiles: [{ kind: 'kpi', label: 'A', value: 1 }],
    })
    expect(data.brand).toEqual({ name: 'Acme', light: { accent: '#0f766e', paper: '#fffdf8', ink: '#1c1917' }, dark: {}, colors: ['#b45309'], fonts: { text: 'Work Sans' }, radius: 4 })
    expect(compileDataArtifact({ brand: { light: { accent: 'nope' } }, tiles: [{ kind: 'kpi', label: 'A', value: 1 }] }).brand).toBeUndefined()
  })

  it("draws the brand's colours, fonts and corners over the style", () => {
    const data = compileDataArtifact({ style: 'midnight', brand: ACME, tiles: [{ kind: 'kpi', label: 'A', value: 1 }] })
    const look = dashboardLook('midnight', 'light', [], data.brand)!
    const vars = look.vars as Record<string, string>
    expect(look.paper).toBe('#FFFDF8')
    expect(vars['--art-paper']).toBe('#FFFDF8')
    expect(vars['--art-accent']).toBe('#0F766E')
    expect(vars['--art-ink']).toBe('#1C1917')
    expect(vars['--dash-title-font']).toContain('"Instrument Serif"')
    expect(vars.fontFamily).toContain('"Work Sans"')
    expect(vars['--dash-radius']).toBe('4px')
    // The system's further colour leads the charts, then its accent
    expect(look.palette.slice(0, 2)).toEqual(['#B45309', '#0F766E'])
    expect(look.families).toEqual(expect.arrayContaining(['Instrument Serif', 'Work Sans']))
    expect(look.brand).toBe('Acme')
  })

  it('a brand alone draws over the app look; dark keeps the dark ground and takes the light accent', () => {
    const light = dashboardLook(undefined, 'light', [], { light: { accent: '#7c3aed' }, dark: {}, colors: [], fonts: {} })!
    expect((light.vars as Record<string, string>)['--art-accent']).toBe('#7C3AED')
    expect(light.style).toBeUndefined()
    const dark = dashboardLook('studio', 'dark', [], { light: { accent: '#7c3aed', paper: '#ffffff', ink: '#111111' }, dark: {}, colors: [], fonts: {} })!
    expect(dark.paper).toBe(getDesignStyle('studio')!.dark.surface)
    expect(hexContrast((dark.vars as Record<string, string>)['--art-accent']!, dark.paper)).toBeGreaterThanOrEqual(4.5)
  })

  // Brands a design system may well have: a light blue, a yellow, a dark paper, a pale paper with grey text
  const BRANDS = [
    { light: { accent: '#3b82f6' }, dark: {}, colors: ['#22d3ee', '#facc15'], fonts: {} },
    { light: { accent: '#facc15', paper: '#ffffff', ink: '#444444', muted: '#bbbbbb' }, dark: { accent: '#facc15', paper: '#0b0b0b' }, colors: [], fonts: {} },
    { light: { accent: 'hsl(330 80% 60%)', paper: '#f4efe6', rule: '#e0d6c4' }, dark: { accent: '#f472b6', paper: '#1d1a17', ink: '#f5f0e8', muted: '#6b6259' }, colors: ['#0e7490'], fonts: {} },
  ]
  for (const style of [undefined, ...DESIGN_STYLES.map(s => s.id)]) {
    for (const scheme of ['light', 'dark'] as const) {
      it(`${style ?? 'app look'} ${scheme}: every brand still reads (text 4.5:1, charts 3:1)`, () => {
        for (const brand of BRANDS) {
          const look = dashboardLook(style, scheme, [], brand)!
          const c = look.colors
          for (const ground of [c.surface, c.paper]) {
            for (const text of [c.ink, c.muted, c.accent]) expect(hexContrast(text, ground)).toBeGreaterThanOrEqual(4.5)
          }
          expect(hexContrast(c.accentInk, c.accent)).toBeGreaterThanOrEqual(4.5)
          expect(hexContrast(c.accent, c.accentSoft)).toBeGreaterThanOrEqual(4.5)
          for (const colour of [c.good, c.bad]) expect(hexContrast(colour, chipGround(colour, c.surface))).toBeGreaterThanOrEqual(4.5)
          expect(look.palette.length).toBeGreaterThanOrEqual(5)
          for (const colour of look.palette) expect(hexContrast(colour, look.paper)).toBeGreaterThanOrEqual(CHART_MIN_CONTRAST)
        }
      })
    }
  }

  it('the renderer marks the brand and opens with the band', () => {
    const html = renderToStaticMarkup(<DataArtifactRenderer content={JSON.stringify({ title: 'Revenue', brand: ACME, tiles: [{ kind: 'kpi', label: 'A', value: 1 }] })} scheme="light" />)
    expect(html).toContain('data-brand="Acme"')
    expect(html).toContain('data-testid="data-header"')
    expect(html).toContain('--art-accent:#0F766E')
  })
})
