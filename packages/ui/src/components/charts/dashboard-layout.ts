/**
 * How a `data` artifact's dashboard lays out (ART-34): KPI rows that never leave one card alone,
 * and one source line when every tile shares it. Pure, so the renderer and the tests share it.
 */

import type { TileSource } from './data-artifact'

/** Tiles share one source line when every tile names the same source and time: then it shows once, at the foot. */
export function sharedProvenance(tiles: readonly TileSource[]): TileSource | undefined {
  const keyOf = (tile: TileSource) => `${tile.source ?? ''}|${tile.asOf ?? ''}`
  const first = tiles[0]
  if (!first || (!first.source && !first.asOf)) return undefined
  return tiles.every(tile => keyOf(tile) === keyOf(first)) ? { source: first.source, asOf: first.asOf } : undefined
}

/**
 * How many KPI cards a row holds at `width` px: as many as fit (each at least `min` px, at most
 * four), then evened out so the rows hold the same number (four cards are 4, 2 + 2 or one a row,
 * never 3 + 1). A count with no even split leaves its last card spanning the rest of its row.
 */
export function kpiColumns(count: number, width: number, min = 150, gap = 12): number {
  if (count <= 0) return 1
  const fit = Math.max(1, Math.min(4, count, Math.floor((width + gap) / (min + gap))))
  const rows = Math.ceil(count / fit)
  return Math.ceil(count / rows)
}
