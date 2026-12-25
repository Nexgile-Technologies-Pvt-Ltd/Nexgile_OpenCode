/** Whether memory grows in a long run (L5, A2): the average of a window after the warm-up beside that of the last window. */

/** The warm-up (the first hour, or a quarter of a shorter run) and the averaging window (2 minutes, 10 at 24 h). */
export function soakWindows(durationMs: number): { warmupMs: number; averageMs: number } {
  const warmupMs = Math.min(3_600_000, Math.round(durationMs / 4))
  return { warmupMs, averageMs: durationMs >= 6 * 3_600_000 ? 600_000 : Math.min(120_000, Math.round(durationMs / 8)) }
}

/** Growth from the average of `samples` in `[from, from + w)` to their average in the last `w` before `end`. */
export function growth(samples: ReadonlyArray<{ at: number; value: number }>, from: number, end: number, w: number): number | null {
  const avg = (a: number, b: number) => {
    const xs = samples.filter((s) => s.at >= a && s.at < b).map((s) => s.value)
    return xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : null
  }
  const first = avg(from, from + w)
  const last = avg(end - w, end + 1)
  if (first === null || last === null || first <= 0) return null
  return (last - first) / first
}

/** The least-squares slope of `samples` from `from` on, in value units an hour; null with fewer than 3 samples. */
export function slopePerHour(samples: ReadonlyArray<{ at: number; value: number }>, from: number): number | null {
  const xs = samples.filter((s) => s.at >= from)
  if (xs.length < 3) return null
  const mx = xs.reduce((n, s) => n + s.at, 0) / xs.length
  const my = xs.reduce((n, s) => n + s.value, 0) / xs.length
  let num = 0
  let den = 0
  for (const s of xs) {
    num += (s.at - mx) * (s.value - my)
    den += (s.at - mx) ** 2
  }
  return den > 0 ? (num / den) * 3_600_000 : null
}
