/**
 * A dashboard in a design style (ART-56, #293): the style's colours, fonts, radii and shadows as
 * the custom properties the dashboard draws with, the chart colours on its card ground, and the
 * tints of the delta chips worked out so their text keeps 4.5:1.
 *
 * Without a style the dashboard keeps the app's artifact look (`--art-*`, ART-12). A `brand` (the
 * design system in force when it was saved) is drawn over either, so the design system wins: its
 * accent, paper, ink, muted and rule colours, its further colours first in the charts, its kit
 * fonts and its corner radius. A brand colour that would not read on the cards (4.5:1 for text) is
 * moved toward the ink until it does, keeping its hue.
 * Pure, apart from `ensureDashboardFonts`, which adds the kit faces to the document.
 */

import type * as React from 'react'
import {
  DESIGN_KIT_FONT_FILES,
  designFontStack,
  designStyleFamilies,
  designStyleShadows,
  getDesignStyle,
  type DesignStyle,
  type DesignStyleColors,
} from '@nexgile/shared/artifacts/design-styles'
import { ARTIFACT_COLOR_TOKENS } from '@nexgile/shared/artifacts/design-tokens'
import { artifactDocumentKitUrl } from '@nexgile/shared/artifacts/frame-policy'
import type { DashboardBrand } from '@nexgile/shared/artifacts/data'
import { contrastRatio, parseColour } from '../canvas/deck-rules'
import { chartPalette, type ChartScheme } from './chart-palette'

export interface DashboardLook {
  /** Absent for a brand over the app's own look */
  style?: DesignStyle
  colors: DesignStyleColors
  /** The kit families the look draws with, for `ensureDashboardFonts` */
  families: string[]
  /** The design system's name, when a brand is drawn */
  brand?: string
  /** Custom properties for the dashboard's root element */
  vars: React.CSSProperties
  /** The ground charts are drawn on: the cards' */
  paper: string
  /** Axis text and grid lines on that ground */
  ink: { text: string; grid: string }
  /** Series colours, each 3:1 on the card ground */
  palette: string[]
  /** The font stack the chart pictures name (an image loads no font, so the fallbacks draw it until the face is installed) */
  chartFont?: string
}

/** `a` mixed into `b` by `share` (0 to 1), as `#RRGGBB`. */
export function mixHex(a: string, b: string, share: number): string {
  const x = parseColour(a)
  const y = parseColour(b)
  if (!x || !y) return b
  const channel = (i: number) => Math.round(x[i]! * share + y[i]! * (1 - share))
  return `#${[0, 1, 2].map(i => channel(i).toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

export function hexContrast(text: string, ground: string): number {
  const fg = parseColour(text)
  const bg = parseColour(ground)
  return fg && bg ? contrastRatio([fg[0], fg[1], fg[2], 1], [bg[0], bg[1], bg[2], 1]) : 1
}

/** A chip's ground: `colour` tinted into `ground` as far as its text still keeps 4.5:1 (the bare ground at worst). */
export function chipGround(colour: string, ground: string): string {
  for (const share of [0.14, 0.1, 0.06]) {
    const tinted = mixHex(colour, ground, share)
    if (hexContrast(colour, tinted) >= 4.5) return tinted
  }
  return ground
}

/** `colour` as `#RRGGBB`, or undefined when it cannot be read. */
export function toHex(colour: string | undefined): string | undefined {
  const rgba = colour ? parseColour(colour) : undefined
  return rgba ? `#${[0, 1, 2].map(i => Math.round(rgba[i]!).toString(16).padStart(2, '0')).join('')}`.toUpperCase() : undefined
}

/** `colour` moved toward `ink` (keeping its hue) until it reads at `min` on `ground`; `ink` at worst. */
export function readableOn(colour: string, ground: string, ink: string, min = 4.5): string {
  for (let share = 0; share <= 1.0001; share += 0.05) {
    const next = mixHex(ink, colour, share)
    if (hexContrast(next, ground) >= min) return next
  }
  return ink
}

/** The app's artifact look (ART-12) as style colours, for a brand drawn without a style. */
function appColors(scheme: ChartScheme): DesignStyleColors {
  const t = ARTIFACT_COLOR_TOKENS[scheme]
  return {
    paper: t.well,
    surface: t.paper,
    well: t.well,
    ink: t.ink,
    muted: t['ink-muted'],
    rule: t.rule,
    accent: t.accent,
    accentInk: t['accent-ink'],
    accentSoft: t['accent-soft'],
    accent2: t.accent,
    good: t['chart-6'],
    warn: t.danger,
    bad: t.danger,
    heroFrom: t.paper,
    heroTo: t.paper,
    chart: [1, 2, 3, 4, 5, 6, 7, 8].map(n => t[`chart-${n}` as 'chart-1']),
  }
}

/**
 * The brand's colours over `base`: each readable on the cards (text 4.5:1 on the card and the
 * ground), the accent's ink and soft tint worked out from it. In dark only what the brand's dark
 * theme sets, apart from the accent, which follows the light one when dark has none.
 */
function brandedColors(base: DesignStyleColors, brand: DashboardBrand, scheme: ChartScheme): DesignStyleColors {
  const roles = scheme === 'dark' ? { ...brand.dark, accent: brand.dark.accent ?? brand.light.accent } : brand.light
  const c = { ...base }
  const paper = toHex(roles.paper)
  if (paper) {
    c.surface = paper
    c.paper = mixHex(c.ink, paper, 0.035)
    c.well = mixHex(c.ink, paper, 0.06)
    c.heroFrom = paper
    c.heroTo = paper
  }
  // Text sits on the cards and on the page: it has to read on both
  const worst = (colour: string) => Math.min(hexContrast(colour, c.surface), hexContrast(colour, c.paper))
  const fit = (colour: string) => {
    for (let share = 0; share <= 1.0001; share += 0.05) {
      const next = mixHex(c.ink, colour, share)
      if (worst(next) >= 4.5) return next
    }
    return c.ink
  }
  const ink = toHex(roles.ink)
  if (ink && worst(ink) >= 4.5) c.ink = ink
  else if (worst(c.ink) < 4.5) c.ink = ARTIFACT_COLOR_TOKENS[scheme].ink
  const muted = toHex(roles.muted)
  c.muted = fit(muted ?? c.muted)
  const rule = toHex(roles.rule)
  c.rule = rule ?? (paper ? mixHex(c.ink, c.surface, 0.14) : c.rule)
  const accent = toHex(roles.accent)
  if (accent || paper) {
    c.accent = fit(accent ?? c.accent)
    c.accent2 = c.accent
    // Text on the accent fill: the app's light or dark accent ink, whichever reads better
    const [onDark, onLight] = [ARTIFACT_COLOR_TOKENS.light['accent-ink'], ARTIFACT_COLOR_TOKENS.dark['accent-ink']]
    c.accentInk = hexContrast(onDark, c.accent) >= hexContrast(onLight, c.accent) ? onDark : onLight
    c.accentSoft = chipGround(c.accent, c.surface)
  }
  if (paper) {
    c.good = readableOn(c.good, c.surface, c.ink)
    c.bad = readableOn(c.bad, c.surface, c.ink)
  }
  return c
}

/**
 * The look of `styleId` in `scheme`, with `brand` drawn over it; undefined for no style (or an
 * unknown one) and no brand.
 */
export function dashboardLook(styleId: string | undefined, scheme: ChartScheme, brandColors: readonly string[] = [], brand?: DashboardBrand): DashboardLook | undefined {
  const style = styleId ? getDesignStyle(styleId) : undefined
  if (!style && !brand) return undefined
  const base = style ? (scheme === 'dark' ? style.dark : style.light) : appColors(scheme)
  const c = brand ? brandedColors(base, brand, scheme) : base
  const fontFamilies = {
    display: brand?.fonts.display ?? style?.fonts.display,
    text: brand?.fonts.text ?? style?.fonts.text,
  }
  const display = fontFamilies.display ? designFontStack(fontFamilies.display) : undefined
  const text = fontFamilies.text ? designFontStack(fontFamilies.text) : undefined
  const radius = brand?.radius !== undefined ? { sm: Math.min(brand.radius, 6), md: brand.radius, lg: Math.round(brand.radius * 1.5) } : style?.radius
  const vars: Record<string, string> = {
    '--art-well': c.paper,
    '--art-paper': c.surface,
    '--art-ink': c.ink,
    '--art-ink-muted': c.muted,
    '--art-rule': c.rule,
    '--art-accent': c.accent,
    '--art-accent-ink': c.accentInk,
    '--art-accent-soft': c.accentSoft,
    '--art-danger': c.bad,
    '--art-danger-soft': chipGround(c.bad, c.surface),
    '--dash-good': c.good,
    '--dash-good-soft': chipGround(c.good, c.surface),
    '--dash-bad': c.bad,
    '--dash-bad-soft': chipGround(c.bad, c.surface),
    '--dash-neutral-soft': c.well,
    '--dash-accent-2': c.accent2,
    '--dash-hero-from': c.heroFrom,
    '--dash-hero-to': c.heroTo,
  }
  if (style) {
    const shadow = designStyleShadows(style, scheme)
    vars['--art-shadow-sm'] = shadow.sm
    vars['--art-shadow-md'] = shadow.md
    vars['--dash-title-weight'] = String(Math.min(style.fonts.displayWeight, 700))
    vars['--dash-title-tracking'] = `${style.fonts.displayTracking}em`
  }
  if (radius) {
    vars['--art-radius-sm'] = `${radius.sm}px`
    vars['--art-radius-md'] = `${radius.md}px`
    vars['--art-radius-lg'] = `${radius.lg}px`
    vars['--dash-radius'] = `${radius.md}px`
    vars['--dash-radius-lg'] = `${radius.lg}px`
  }
  if (text) {
    vars['--art-font-text'] = text
    vars.fontFamily = text
  }
  if (display) {
    vars['--art-font-display'] = display
    vars['--dash-title-font'] = display
  }
  c.chart.forEach((colour, i) => (vars[`--art-chart-${i + 1}`] = colour))
  // The design system's colours lead the charts: its own further colours, then its accent
  const preferred = brand ? [...brandColors, ...brand.colors.map(toHex), c.accent] : [...brandColors]
  const palette = chartPalette(scheme, [...preferred, ...c.chart], c.surface)
  if (brand) palette.forEach((colour, i) => (vars[`--art-chart-${i + 1}`] = colour))
  return {
    ...(style && { style }),
    colors: c,
    families: [...new Set([...(style ? designStyleFamilies(style) : []), ...(fontFamilies.display ? [fontFamilies.display] : []), ...(fontFamilies.text ? [fontFamilies.text] : [])])],
    ...(brand?.name && { brand: brand.name }),
    vars: vars as React.CSSProperties,
    paper: c.surface,
    ink: { text: c.muted, grid: c.rule },
    palette,
    ...(text && { chartFont: text }),
  }
}

/** Families already added to the document. */
const added = new Set<string>()

/**
 * Adds the look's kit faces to the document once each (`kit:fonts/…`, which the app's
 * `font-src` allows; the frames origin's kit in the web, WEB-13); where neither answers the
 * fallbacks in the stacks draw the text.
 */
export function ensureDashboardFonts(look: Pick<DashboardLook, 'families'> | undefined): void {
  if (!look || typeof document === 'undefined' || !document.head) return
  const rules: string[] = []
  for (const family of look.families) {
    if (added.has(family)) continue
    added.add(family)
    for (const [file, fontStyle, weight] of DESIGN_KIT_FONT_FILES[family] ?? []) {
      rules.push(`@font-face{font-family:"${family}";font-style:${fontStyle};font-weight:${weight};font-display:swap;src:url("${artifactDocumentKitUrl(`fonts/${file}`)}") format("woff2")}`)
    }
  }
  if (rules.length === 0) return
  const el = document.createElement('style')
  el.setAttribute('data-dashboard-fonts', look.families.join(','))
  el.textContent = rules.join('\n')
  document.head.appendChild(el)
}
