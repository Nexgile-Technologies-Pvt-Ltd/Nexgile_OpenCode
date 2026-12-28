/** The one thing of a level of the map that somebody should look at first (MAP-3), for the line at the lower end. Pure. */
import type { DesignMap, DesignMapBox, DesignMapMark } from '@nexgile/platform-client'

export type MapFirst =
  /** Somebody has to say which side is right; `mark`: something that must not be touched stands at the same box. */
  | { is: 'difference'; number: number; box: DesignMapBox | null; mark: DesignMapMark | null; more: number }
  /** A place that a text names is not in the code. */
  | { is: 'missing'; box: DesignMapBox }
  | { is: 'mark'; mark: DesignMapMark }

/** A difference that waits comes before a place that is missing, and both before what must not be touched. */
export function firstOf(level: Pick<DesignMap, 'boxes' | 'differences' | 'marks'>): MapFirst | null {
  const byId = new Map(level.boxes.map((b) => [b.id, b]))
  const waiting = level.differences.filter((d) => d.state === 'waits')
  const [first] = waiting
  if (first) {
    // the piece says more than the part it is in
    const boxes = first.boxes.flatMap((id) => byId.get(id) ?? []).sort((a, b) => Number(a.parent === null) - Number(b.parent === null))
    const at = new Set(first.boxes)
    return { is: 'difference', number: first.number, box: boxes[0] ?? null, mark: level.marks.find((m) => m.boxes.some((id) => at.has(id))) ?? null, more: waiting.length - 1 }
  }
  const missing = level.boxes.filter((b) => b.missing > 0).sort((a, b) => Number(a.parent === null) - Number(b.parent === null) || b.missing - a.missing)
  if (missing[0]) return { is: 'missing', box: missing[0] }
  return level.marks[0] ? { is: 'mark', mark: level.marks[0] } : null
}
