/**
 * A whiteboard's colours (ART-50, #283), from the artifact look's tokens (ART-12): the board is
 * the paper, frames the well, lines the muted ink, and each sticky colour a tint of one chart
 * colour over the paper, so stickies follow the same palette as charts in light and dark and the
 * ink reads on every one (at least 4.5:1, checked by the test). Pure and browser-safe.
 */

import { ARTIFACT_COLOR_TOKENS, type ArtifactColorToken } from '../../artifacts/design-tokens.ts'
import type { WhiteboardColor, WhiteboardNode } from './whiteboard.ts'

export interface WhiteboardPalette {
  background: string
  text: string
  muted: string
  line: string
  frameFill: string
  frameStroke: string
  shapeFill: string
  shapeStroke: string
  sticky: Record<WhiteboardColor, string>
}

/** The chart colour each sticky colour is tinted from. */
const STICKY_SOURCE: Record<WhiteboardColor, ArtifactColorToken> = {
  yellow: 'chart-4',
  orange: 'chart-2',
  pink: 'chart-5',
  purple: 'chart-7',
  blue: 'chart-3',
  teal: 'chart-1',
  green: 'chart-6',
  gray: 'chart-8',
}

/** How much of the chart colour goes into a sticky, by theme. */
const STICKY_STRENGTH = { light: 0.3, dark: 0.32 } as const

function channels(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
}

/** `a` laid over `b` at `amount` (0..1), as `#rrggbb`. */
export function tint(a: string, b: string, amount: number): string {
  const ca = channels(a)
  const cb = channels(b)
  return `#${ca.map((v, i) => Math.round(v * amount + cb[i]! * (1 - amount)).toString(16).padStart(2, '0')).join('')}`
}

function paletteFor(theme: 'light' | 'dark'): WhiteboardPalette {
  const tokens = ARTIFACT_COLOR_TOKENS[theme]
  const sticky = Object.fromEntries(
    (Object.keys(STICKY_SOURCE) as WhiteboardColor[]).map((c) => [c, tint(tokens[STICKY_SOURCE[c]], tokens.paper, STICKY_STRENGTH[theme])]),
  ) as Record<WhiteboardColor, string>
  return {
    background: tokens.paper,
    text: tokens.ink,
    muted: tokens['ink-muted'],
    line: tokens['ink-muted'],
    frameFill: tokens.well,
    frameStroke: tokens.rule,
    shapeFill: tokens.paper,
    shapeStroke: tokens['ink-muted'],
    sticky,
  }
}

/** The board's colours in light and dark. */
export const WHITEBOARD_PALETTES: Record<'light' | 'dark', WhiteboardPalette> = { light: paletteFor('light'), dark: paletteFor('dark') }

/** A node's fill: a sticky's colour (yellow by default), a frame's well, a shape's paper; none for text. */
export function nodeFill(node: Pick<WhiteboardNode, 'kind' | 'color'>, palette: WhiteboardPalette): string {
  if (node.kind === 'sticky') return palette.sticky[node.color ?? 'yellow']
  if (node.kind === 'frame') return node.color ? palette.sticky[node.color] : palette.frameFill
  if (node.kind === 'shape') return node.color ? palette.sticky[node.color] : palette.shapeFill
  return 'none'
}
