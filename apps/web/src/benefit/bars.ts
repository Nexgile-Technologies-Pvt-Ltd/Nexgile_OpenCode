/** Where the bars of a chart stand (CTL-11), apart from React so that it can be tested alone. */

/** A scale from 0 to a round number that holds the largest value, with a line at each step. Whole numbers only: there is no half pull request. */
export function scaleOf(largest: number): { to: number; ticks: number[] } {
  if (largest <= 0) return { to: 1, ticks: [0, 1] }
  const rough = largest / 4
  const size = 10 ** Math.floor(Math.log10(Math.max(rough, 1)))
  const step = [1, 2, 5, 10].map((n) => n * size).find((n) => n >= rough) ?? 10 * size
  const to = Math.ceil(largest / step) * step
  return { to, ticks: Array.from({ length: to / step + 1 }, (_, at) => at * step) }
}

export interface BarPlace { x: number; width: number }
/** The bars side by side, with 2 px or more between them; many of them have less. */
export function barPlaces(count: number, from: number, room: number): BarPlace[] {
  if (count === 0) return []
  const each = room / count
  const gap = each >= 8 ? Math.min(10, Math.max(2, each * 0.2)) : Math.min(1, each * 0.25)
  // One bar alone is no wall
  const width = Math.min(48, each - gap)
  return Array.from({ length: count }, (_, at) => ({ x: from + at * each + (each - width) / 2, width }))
}

/** The names under the bars that have room: every n-th, and always the last one. */
export function namesShown(count: number, each: number, letters: number): Set<number> {
  const every = Math.max(1, Math.ceil((letters * 7 + 8) / each))
  return new Set(Array.from({ length: count }, (_, at) => at).filter((at) => (count - 1 - at) % every === 0))
}

/** The outline of a part of a bar; `isTop`: its upper corners are round. */
export function barPath({ x, width }: BarPlace, top: number, bottom: number, isTop: boolean): string {
  const r = isTop ? Math.min(4, width / 2, bottom - top) : 0
  const n = (value: number) => Number(value.toFixed(2))
  if (r <= 0) return `M${n(x)} ${n(bottom)}V${n(top)}H${n(x + width)}V${n(bottom)}Z`
  return `M${n(x)} ${n(bottom)}V${n(top + r)}Q${n(x)} ${n(top)} ${n(x + r)} ${n(top)}H${n(x + width - r)}Q${n(x + width)} ${n(top)} ${n(x + width)} ${n(top + r)}V${n(bottom)}Z`
}
