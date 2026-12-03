/**
 * The roadmap's dependency lines (SPC-11 step 5): from the end of an item's bar to the start of each item that waits
 * for it. A line is late, drawn in the error colour, when the waiting item starts before the item it waits for is due
 * ("starts before what it waits for ends"). Only lines between two bars on the chart are drawn.
 */
import { BAR_PX, ROW_PX, type RoadmapBarBox } from './roadmap-layout'

export interface DependencyLine {
  /** The item waited for. */
  from: string
  /** The item that waits. */
  to: string
  x1: number
  y1: number
  x2: number
  y2: number
  late: boolean
}

/** Whether an item that starts on `start` waits for one due on `due` too early. */
export function isLate(start: string | null | undefined, due: string | null | undefined): boolean {
  return !!start && !!due && start < due
}

/** The lines among the bars given (each bar's `waitsFor` names what it waits for). */
export function dependencyLines(bars: readonly RoadmapBarBox[]): DependencyLine[] {
  const byKey = new Map(bars.map((b) => [b.item.key, b]))
  const out: DependencyLine[] = []
  for (const to of bars) {
    for (const w of to.item.waitsFor ?? []) {
      const from = byKey.get(w.key)
      if (!from) continue
      // the item's own due date as the API reads it; the bar's end where the list did not say
      const due = w.dueDate ?? from.item.dueDate ?? from.end
      out.push({
        from: from.item.key,
        to: to.item.key,
        x1: from.x + from.width,
        y1: from.y + BAR_PX / 2,
        x2: to.x,
        y2: to.y + BAR_PX / 2,
        late: isLate(to.item.startDate ?? to.start, due),
      })
    }
  }
  return out
}

/**
 * The line's path: out of the first bar's end, down or up to the second bar's row, into its start. When the second
 * bar starts before the first ends, the line goes round: down between the two rows, back, and in from the left.
 */
export function pathOf(line: Pick<DependencyLine, 'x1' | 'y1' | 'x2' | 'y2'>, step = 8): string {
  const { x1, y1, x2, y2 } = line
  if (x2 - x1 >= step * 2) {
    const mid = x1 + step
    return `M${x1} ${y1}H${mid}V${y2}H${x2}`
  }
  // between the two rows; in the same row, the gap below it
  const between = y1 === y2 ? y1 + ROW_PX / 2 : y1 + (y2 - y1) / 2
  return `M${x1} ${y1}H${x1 + step}V${between}H${x2 - step}V${y2}H${x2}`
}
