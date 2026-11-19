/**
 * Chart colours (ART-34, #267): every series colour keeps 3:1 against the paper it is drawn on, in
 * the light and the dark theme (WCAG 1.4.11, non-text contrast). The design system's accent and
 * brand colours come first when they keep it (ART-32 / ART-12 tokens); the built-in palette fills
 * the rest.
 *
 * Pure and browser-safe.
 */

import { contrastRatio, parseColour } from '../canvas/deck-rules'

export type ChartScheme = 'light' | 'dark'

/** The lowest contrast a series colour keeps against the paper. */
export const CHART_MIN_CONTRAST = 3

/** The paper charts sit on when nothing else is given (the dashboard's card). */
export const CHART_PAPER: Record<ChartScheme, string> = { light: '#FFFFFF', dark: '#16181D' }

/** Text and grid colours for chart labels on that paper. */
export const CHART_INK: Record<ChartScheme, { text: string; grid: string }> = {
  light: { text: '#374151', grid: '#E5E7EB' },
  dark: { text: '#D1D5DB', grid: '#2E323A' },
}

/** Built-in series colours, ordered so neighbours differ in hue and lightness. */
export const CHART_PALETTES: Record<ChartScheme, readonly string[]> = {
  light: ['#4F46E5', '#0369A1', '#B45309', '#047857', '#BE123C', '#7C3AED', '#0F766E', '#A21CAF'],
  dark: ['#818CF8', '#38BDF8', '#FBBF24', '#34D399', '#FB7185', '#C084FC', '#2DD4BF', '#F0ABFC'],
}

/** Contrast of `colour` on `paper` (1 when either cannot be read). */
export function contrastOn(colour: string, paper: string): number {
  const fg = parseColour(colour)
  const bg = parseColour(paper)
  return fg && bg ? contrastRatio([fg[0], fg[1], fg[2], 1], [bg[0], bg[1], bg[2], 1]) : 1
}

/** Colours under 3:1 against the paper, with their ratio (a unit check and the dashboard's own). */
export function paletteProblems(palette: readonly string[], paper: string): { colour: string; ratio: number }[] {
  return palette.map(colour => ({ colour, ratio: contrastOn(colour, paper) })).filter(({ ratio }) => ratio < CHART_MIN_CONTRAST)
}

/**
 * The palette for a scheme: `preferred` colours (the design system's accent and brand colours)
 * that keep 3:1 on the paper, then the built-in ones, without repeats, at most 8.
 */
export function chartPalette(scheme: ChartScheme, preferred: readonly (string | undefined)[] = [], paper: string = CHART_PAPER[scheme]): string[] {
  const out: string[] = []
  for (const colour of [...preferred, ...CHART_PALETTES[scheme]]) {
    if (!colour || out.length >= 8) continue
    const upper = colour.toUpperCase()
    if (out.includes(upper) || contrastOn(upper, paper) < CHART_MIN_CONTRAST) continue
    out.push(upper)
  }
  return out
}
