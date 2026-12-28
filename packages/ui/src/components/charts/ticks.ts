/** Where the lines of an axis stand. Without an import, so that a chart outside of the design tokens can use it too. */
function niceStep(range: number, targetTicks: number): number {
  const raw = range / Math.max(1, targetTicks)
  const power = Math.pow(10, Math.floor(Math.log10(raw)))
  const fraction = raw / power
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10
  return nice * power
}

/** Axis ticks that include zero and cover [min, max]. */
export function axisTicks(min: number, max: number, target = 5, includeZero = true): number[] {
  const lo = includeZero ? Math.min(0, min) : min
  const hi = includeZero ? Math.max(0, max) : max
  if (hi === lo) return includeZero ? [0, 1] : [lo - 1, lo, lo + 1]
  const step = niceStep(hi - lo, target)
  const start = Math.floor(lo / step) * step
  const ticks: number[] = []
  for (let v = start; v <= hi + step * 0.5 && ticks.length < 50; v += step) ticks.push(Math.round(v / step) * step)
  if (ticks[ticks.length - 1]! < hi) ticks.push(ticks[ticks.length - 1]! + step)
  return ticks
}
