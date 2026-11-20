/**
 * A dashboard in a design style (ART-56, #293): the style's colours, fonts, radii and shadows as
 * the custom properties the dashboard draws with, the chart colours on its card ground, and the
 * tints of the delta chips worked out so their text keeps 4.5:1.
 *
 * Without a style the dashboard keeps the app's artifact look (`--art-*`, ART-12) and none of this
 * applies. Pure, apart from `ensureDashboardFonts`, which adds the style's kit faces to the document.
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
import { contrastRatio, parseColour } from '../canvas/deck-rules'
import { chartPalette, type ChartScheme } from './chart-palette'

export interface DashboardLook {
  style: DesignStyle
  colors: DesignStyleColors
  /** Custom properties for the dashboard's root element */
  vars: React.CSSProperties
  /** The ground charts are drawn on: the cards' */
  paper: string
  /** Axis text and grid lines on that ground */
  ink: { text: string; grid: string }
  /** Series colours, each 3:1 on the card ground */
  palette: string[]
  /** The font stack the chart pictures name (an image loads no font, so the fallbacks draw it until the face is installed) */
  chartFont: string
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

/** The look of `styleId` in `scheme`; undefined for no style or an unknown one. */
export function dashboardLook(styleId: string | undefined, scheme: ChartScheme, brandColors: readonly string[] = []): DashboardLook | undefined {
  const style = styleId ? getDesignStyle(styleId) : undefined
  if (!style) return undefined
  const c = scheme === 'dark' ? style.dark : style.light
  const shadow = designStyleShadows(style, scheme)
  const display = designFontStack(style.fonts.display)
  const text = designFontStack(style.fonts.text)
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
    '--art-shadow-sm': shadow.sm,
    '--art-shadow-md': shadow.md,
    '--art-radius-sm': `${style.radius.sm}px`,
    '--art-radius-md': `${style.radius.md}px`,
    '--art-radius-lg': `${style.radius.lg}px`,
    '--art-font-text': text,
    '--art-font-display': display,
    '--dash-radius': `${style.radius.md}px`,
    '--dash-radius-lg': `${style.radius.lg}px`,
    '--dash-title-font': display,
    '--dash-title-weight': String(Math.min(style.fonts.displayWeight, 700)),
    '--dash-title-tracking': `${style.fonts.displayTracking}em`,
    '--dash-good': c.good,
    '--dash-good-soft': chipGround(c.good, c.surface),
    '--dash-bad': c.bad,
    '--dash-bad-soft': chipGround(c.bad, c.surface),
    '--dash-neutral-soft': c.well,
    '--dash-accent-2': c.accent2,
    '--dash-hero-from': c.heroFrom,
    '--dash-hero-to': c.heroTo,
    fontFamily: text,
  }
  c.chart.forEach((colour, i) => (vars[`--art-chart-${i + 1}`] = colour))
  return {
    style,
    colors: c,
    vars: vars as React.CSSProperties,
    paper: c.surface,
    ink: { text: c.muted, grid: c.rule },
    palette: chartPalette(scheme, [...brandColors, ...c.chart], c.surface),
    chartFont: text,
  }
}

/** Families already added to the document. */
const added = new Set<string>()

/**
 * Adds the style's kit faces to the document once each (`kit:fonts/…`, which the app's
 * `font-src` allows); where `kit:` does not answer the fallbacks in the stacks draw the text.
 */
export function ensureDashboardFonts(style: DesignStyle | undefined): void {
  if (!style || typeof document === 'undefined' || !document.head) return
  const rules: string[] = []
  for (const family of designStyleFamilies(style)) {
    if (added.has(family)) continue
    added.add(family)
    for (const [file, fontStyle, weight] of DESIGN_KIT_FONT_FILES[family] ?? []) {
      rules.push(`@font-face{font-family:"${family}";font-style:${fontStyle};font-weight:${weight};font-display:swap;src:url("kit:fonts/${file}") format("woff2")}`)
    }
  }
  if (rules.length === 0) return
  const el = document.createElement('style')
  el.setAttribute('data-dashboard-fonts', style.id)
  el.textContent = rules.join('\n')
  document.head.appendChild(el)
}
