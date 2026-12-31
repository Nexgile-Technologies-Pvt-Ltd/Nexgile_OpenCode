/** The numbers of `run.ts`, without Docker. */
export interface Kill {
  /** `nothing`: the container had ended by itself. */
  at: 'copying' | 'machine' | 'workspace' | 'nothing'
  afterMs: number
}

/** The nearest-rank percentile; 0 of nothing. */
export function percentile(values: readonly number[], percent: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil((sorted.length * percent) / 100) - 1)] ?? 0
}

/** `copying 10, machine 9, workspace 10, nothing 1`. */
export function reachOf(results: readonly { killed: Kill['at'] }[]): string {
  const counts = new Map<string, number>()
  for (const { killed } of results) counts.set(killed, (counts.get(killed) ?? 0) + 1)
  return [...counts].map(([at, n]) => `${at} ${n}`).join(', ')
}
