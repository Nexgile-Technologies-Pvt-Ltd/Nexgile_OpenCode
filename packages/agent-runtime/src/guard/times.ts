/** How long calls took, as steps of a scale: each a fifth longer than the one before. So the middle of millions of calls comes from a few numbers. */
const STEP = Math.log(1.2)
const MOST = 80

export const stepOfTime = (ms: number): number => (ms <= 1 ? 0 : Math.min(MOST, Math.ceil(Math.log(ms) / STEP)))
const endOf = (step: number): number => Math.exp(step * STEP)

/** The time under which half of the calls were. Null: there were none. */
export function middleTime(sums: ReadonlyArray<{ took: number; calls: number }>): number | null {
  const of = new Map<number, number>()
  for (const { took, calls } of sums) of.set(took, (of.get(took) ?? 0) + calls)
  const all = [...of].sort(([a], [b]) => a - b)
  const half = all.reduce((sum, [, calls]) => sum + calls, 0) / 2
  let before = 0
  for (const [step, calls] of all) {
    if (before + calls >= half) {
      const [from, to] = [step === 0 ? 0 : endOf(step - 1), endOf(step)]
      return Math.max(1, Math.round(from + ((to - from) * (half - before)) / calls))
    }
    before += calls
  }
  return null
}
