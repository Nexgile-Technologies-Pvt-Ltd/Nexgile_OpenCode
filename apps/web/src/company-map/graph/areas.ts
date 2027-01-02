/** The colours of the areas in the graph (GRF-5): one of the six of `--figure-…` for each of the largest areas. Every place that has the colour also has the name. Pure. */
import type { GraphEntry } from '@nexgile/agent-ontology/graph'

export const HUES = 6

/** By the name of the area. The others have none, so that no two have the same. An area keeps its colour when entries come and go: it depends on its name, and on the others only when two want the same one. */
export function huesOf(entries: readonly Pick<GraphEntry, 'area'>[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const { area } of entries) if (area) counts.set(area, (counts.get(area) ?? 0) + 1)
  const largest = [...counts].sort(([a, one], [b, other]) => other - one || (a < b ? -1 : 1)).slice(0, HUES).map(([area]) => area).sort()
  const free = new Set(Array.from({ length: HUES }, (_, hue) => hue))
  return new Map(largest.map((area) => {
    let hue = [...area].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, 7) % HUES
    while (!free.has(hue)) hue = (hue + 1) % HUES
    free.delete(hue)
    return [area, hue]
  }))
}
/** For a style. */
export const hueColour = (hue: number | undefined): string | undefined => (hue === undefined ? undefined : `var(--figure-${hue + 1})`)
